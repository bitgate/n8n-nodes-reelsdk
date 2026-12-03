import type { INode, JsonObject } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import { API_KEYS_URL, BILLING_URL } from './constants';
import type { ApiErrorBody, ReelSdkJob } from './types';

export class ReelSdkApiError extends Error {
	readonly statusCode: number;
	readonly body: ApiErrorBody;
	readonly retryAfterS?: number;

	constructor(statusCode: number, body: ApiErrorBody, retryAfterS?: number) {
		super(body.error?.message ?? `ReelSDK answered with HTTP ${statusCode}`);
		this.name = 'ReelSdkApiError';
		this.statusCode = statusCode;
		this.body = body;
		this.retryAfterS = retryAfterS;
	}

	get code(): string {
		return this.body.error?.code ?? `HTTP_${this.statusCode}`;
	}

	get failedJob(): ReelSdkJob | undefined {
		return this.body.job?.status === 'failed' ? this.body.job : undefined;
	}
}

export class RequestCancelledError extends Error {
	constructor() {
		super('The request was cancelled');
		this.name = 'RequestCancelledError';
	}
}

export interface ErrorContext {
	itemIndex?: number;
	uniqueIdSet?: boolean;
}

export type NodeError = NodeApiError | NodeOperationError;

// Nodes can load their own copy of n8n-workflow, so we also recognize n8n errors by name
export function isNodeError(error: unknown): error is NodeError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return true;
	const name = (error as { name?: unknown } | null)?.name;
	return name === 'NodeApiError' || name === 'NodeOperationError';
}

export function toNodeError(node: INode, error: unknown, context: ErrorContext = {}): NodeError {
	if (isNodeError(error)) return error;
	if (error instanceof ReelSdkApiError) return fromApiError(node, error, context);
	if (error instanceof RequestCancelledError) {
		return new NodeOperationError(node, 'The execution was cancelled', {
			itemIndex: context.itemIndex,
		});
	}
	if (error instanceof Error && isConnectionError(error)) {
		return new NodeApiError(node, error as unknown as JsonObject, {
			message: `Couldn't reach ReelSDK: ${error.message}`,
			description:
				'Check that this n8n instance can reach https://api.reelsdk.com, then try again.',
			itemIndex: context.itemIndex,
			failure: { cause: 'temporarily-unavailable' },
		});
	}
	return new NodeOperationError(node, error as Error, { itemIndex: context.itemIndex });
}

function isConnectionError(error: Error): boolean {
	const code = (error as { code?: unknown }).code;
	return typeof code === 'string' && /^(E[A-Z]+|UND_ERR_[A-Z_]+|ERR_SOCKET_[A-Z_]+)$/.test(code);
}

function fromApiError(node: INode, error: ReelSdkApiError, context: ErrorContext): NodeApiError {
	const details = error.body.error ?? {};
	const response = error.body as unknown as JsonObject;
	const base = { httpCode: String(error.statusCode), itemIndex: context.itemIndex };
	const withRequestId = (description: string) =>
		[description, details.request_id ? `Request ID: ${details.request_id}` : '']
			.filter(Boolean)
			.join(' ');

	const job = error.failedJob;
	if (job) {
		return new NodeApiError(node, response, {
			...base,
			message: sentence(job.error?.message ?? error.message),
			description: withRequestId(
				`Job ${job.id} failed with ${job.error?.code ?? error.code}. Failed jobs are free.`,
			),
		});
	}

	switch (error.code) {
		case 'INSUFFICIENT_CREDIT':
			return new NodeApiError(node, response, {
				...base,
				message: sentence(error.message),
				description: `Top up in one click: ${stringOr(details.top_up_url, stringOr(details.billing_url, BILLING_URL))}`,
				failure: { cause: 'quota-exhausted' },
			});
		case 'UNAUTHORIZED':
			return new NodeApiError(node, response, {
				...base,
				message: 'ReelSDK rejected the API key',
				description: `Check the API key in your ReelSDK credential, or create a new one at ${API_KEYS_URL}`,
				failure: { cause: 'credential-invalid' },
			});
		case 'IDEMPOTENCY_KEY_REUSED': {
			const firstJob =
				typeof details.job_id === 'string' && details.job_id ? ` (${details.job_id})` : '';
			return new NodeApiError(node, response, {
				...base,
				message: context.uniqueIdSet
					? `This Unique ID already made a different video in the last 24 hours${firstJob}.`
					: `This step already started a video for this item with different input${firstJob}.`,
				description: 'Use a new Unique ID for new input, or get the first video with Job > Get.',
				failure: { cause: 'configuration-invalid' },
			});
		}
		case 'RATE_LIMITED':
		case 'UPLOAD_LIMIT_UNPAID':
			return new NodeApiError(node, response, {
				...base,
				message: sentence(error.message),
				description: withRequestId(
					error.retryAfterS === undefined
						? 'ReelSDK is busy. Try again in a moment.'
						: `Try again in ${formatSeconds(error.retryAfterS)}.`,
				),
				failure:
					error.retryAfterS === undefined
						? { cause: 'rate-limited' }
						: { cause: 'rate-limited', retryAfterMs: error.retryAfterS * 1000 },
			});
		case 'INVALID_REQUEST':
		case 'INVALID_JSON':
		case 'UNSUPPORTED_LANGUAGE':
		case 'UNSUPPORTED_FILE_TYPE': {
			const issues = issueSummary(error);
			return new NodeApiError(node, response, {
				...base,
				message: sentence(error.message),
				description: withRequestId(
					issues && issues !== error.message ? issues : 'Check the fields of this step.',
				),
				failure: { cause: 'configuration-invalid' },
			});
		}
		case 'NOT_FOUND':
			return new NodeApiError(node, response, {
				...base,
				message: sentence(error.message),
				description: withRequestId(
					'Check the ID or link, and that it belongs to the ReelSDK account of this credential.',
				),
			});
		default:
			if (error.statusCode >= 500) {
				return new NodeApiError(node, response, {
					...base,
					message: sentence(error.message),
					description: withRequestId('ReelSDK had a hiccup. Try again in a moment.'),
					failure: { cause: 'temporarily-unavailable' },
				});
			}
			return new NodeApiError(node, response, {
				...base,
				message: sentence(error.message),
				description: withRequestId(''),
			});
	}
}

function sentence(message: string): string {
	return message.charAt(0).toUpperCase() + message.slice(1);
}

function stringOr(value: unknown, fallback: string): string {
	return typeof value === 'string' && value !== '' ? value : fallback;
}

function issueSummary(error: ReelSdkApiError): string | undefined {
	const issues = error.body.error?.issues;
	if (!Array.isArray(issues) || issues.length === 0) return undefined;
	return issues
		.map((issue) =>
			issue.path ? `${issue.path}: ${issue.message ?? 'invalid'}` : (issue.message ?? ''),
		)
		.filter(Boolean)
		.join('; ');
}

export function formatSeconds(seconds: number): string {
	if (seconds < 120) return `${seconds} second${seconds === 1 ? '' : 's'}`;
	const minutes = Math.ceil(seconds / 60);
	if (minutes < 120) return `${minutes} minutes`;
	return `${Math.ceil(minutes / 60)} hours`;
}
