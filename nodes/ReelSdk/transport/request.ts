import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	IWebhookFunctions,
} from 'n8n-workflow';
import { sleep } from 'n8n-workflow';

import { API_BASE_URL, CLIENT_HEADERS, CREDENTIAL_TYPE } from './constants';
import { ReelSdkApiError, RequestCancelledError, toNodeError } from './errors';
import type { ApiErrorBody } from './types';

export type ReelSdkContext =
	| IExecuteFunctions
	| IHookFunctions
	| ILoadOptionsFunctions
	| IWebhookFunctions;

export interface ReelSdkRequest {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject | Buffer;
	headers?: Record<string, string>;
	timeoutMs?: number;
	retryBudgetMs?: number;
	resendable?: boolean;
	abortSignal?: AbortSignal;
}

export interface ReelSdkResponse<T> {
	statusCode: number;
	headers: Record<string, string>;
	body: T;
}

export type ApiResult<T> =
	| { ok: true; response: ReelSdkResponse<T> }
	| { ok: false; error: ReelSdkApiError };

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_RETRY_BUDGET_MS = 120_000;
const DEFAULT_THROTTLE_DELAY_S = 5;
const MAX_RESENDS = 4;

const THROTTLE_CODES = new Set(['RATE_LIMITED', 'IDEMPOTENCY_KEY_IN_USE', 'BILLING_UNAVAILABLE']);
const NETWORK_ERROR_CODES = new Set([
	'ECONNRESET',
	'ECONNREFUSED',
	'ECONNABORTED',
	'ETIMEDOUT',
	'ESOCKETTIMEDOUT',
	'EPIPE',
	'EAI_AGAIN',
	'UND_ERR_SOCKET',
	'UND_ERR_CONNECT_TIMEOUT',
	'ERR_SOCKET_CONNECTION_TIMEOUT',
]);

export async function apiRequest<T>(
	context: ReelSdkContext,
	request: ReelSdkRequest,
): Promise<ReelSdkResponse<T>> {
	const result = await apiResult<T>(context, request);
	if (!result.ok) throw result.error;
	return result.response;
}

export async function apiResult<T>(
	context: ReelSdkContext,
	request: ReelSdkRequest,
): Promise<ApiResult<T>> {
	const startedAt = Date.now();
	const retryBudgetMs = request.retryBudgetMs ?? DEFAULT_RETRY_BUDGET_MS;
	let resends = 0;

	for (;;) {
		throwIfCancelled(request.abortSignal);

		let response: IN8nHttpFullResponse;
		try {
			response = (await context.helpers.httpRequestWithAuthentication.call(
				context,
				CREDENTIAL_TYPE,
				toHttpOptions(request),
			)) as IN8nHttpFullResponse;
		} catch (error) {
			throwIfCancelled(request.abortSignal);

			// A dropped connection is safe to resend when the request is idempotent
			const canResend = request.resendable && resends < MAX_RESENDS && isNetworkError(error);
			if (!canResend) throw toNodeError(context.getNode(), error);
			resends++;
			await pause(backoffMs(resends), request.abortSignal);
			continue;
		}

		const headers = normalizeHeaders(response.headers);
		const body = parseBody(response.body);
		if (response.statusCode < 400) {
			return { ok: true, response: { statusCode: response.statusCode, headers, body: body as T } };
		}

		const error = new ReelSdkApiError(
			response.statusCode,
			toErrorBody(body, response.statusCode),
			retryAfterSeconds(headers),
		);

		// A failed job is an answer, never a hiccup to retry
		let delayMs: number | undefined;
		if (!error.body.job && THROTTLE_CODES.has(error.code)) {
			delayMs = (error.retryAfterS ?? DEFAULT_THROTTLE_DELAY_S) * 1000;
		} else if (request.resendable && isServerHiccup(error) && resends < MAX_RESENDS) {
			resends++;
			delayMs = backoffMs(resends);
		}

		if (delayMs === undefined || Date.now() - startedAt + delayMs > retryBudgetMs)
			return { ok: false, error };
		await pause(delayMs, request.abortSignal);
	}
}

export async function pause(ms: number, signal?: AbortSignal): Promise<void> {
	throwIfCancelled(signal);
	if (!signal) {
		await sleep(ms);
		return;
	}

	let onAbort: (() => void) | undefined;
	const cancelled = new Promise<void>((resolve) => {
		onAbort = () => resolve();
		signal.addEventListener('abort', onAbort, { once: true });
	});
	await Promise.race([sleep(ms), cancelled]);
	if (onAbort) signal.removeEventListener('abort', onAbort);
	throwIfCancelled(signal);
}

export function throwIfCancelled(signal?: AbortSignal): void {
	if (signal?.aborted) throw new RequestCancelledError();
}

export function isNetworkError(error: unknown): boolean {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && current; depth++) {
		const code = (current as { code?: unknown }).code;
		if (typeof code === 'string' && NETWORK_ERROR_CODES.has(code)) return true;
		current = (current as { cause?: unknown }).cause;
	}
	const message = String((error as { message?: unknown })?.message ?? '');
	return /socket hang up|network error|timeout of \d+ms exceeded|other side closed/i.test(message);
}

export function backoffMs(attempt: number): number {
	return Math.min(10_000, 500 * 2 ** (attempt - 1));
}

function toHttpOptions(request: ReelSdkRequest): IHttpRequestOptions {
	const rawBody = Buffer.isBuffer(request.body);
	return {
		method: request.method,
		url: request.path.startsWith('https://') ? request.path : `${API_BASE_URL}${request.path}`,
		qs: request.qs,
		body: request.body,
		headers: { Accept: 'application/json', ...CLIENT_HEADERS, ...request.headers },
		json: !rawBody,
		timeout: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		abortSignal: request.abortSignal,
	};
}

function isServerHiccup(error: ReelSdkApiError): boolean {
	return !error.body.job && [500, 502, 503, 504].includes(error.statusCode);
}

function normalizeHeaders(
	headers: IN8nHttpFullResponse['headers'] | undefined,
): Record<string, string> {
	const normalized: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers ?? {})) {
		if (value === undefined || value === null) continue;
		normalized[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
	}
	return normalized;
}

function parseBody(body: unknown): unknown {
	if (Buffer.isBuffer(body)) body = body.toString('utf8');
	if (typeof body !== 'string') return body ?? {};
	if (body.trim() === '') return {};
	try {
		return JSON.parse(body) as unknown;
	} catch {
		return body;
	}
}

function toErrorBody(body: unknown, statusCode: number): ApiErrorBody {
	if (body && typeof body === 'object' && !Array.isArray(body)) return body as ApiErrorBody;
	const text = typeof body === 'string' ? body.trim().slice(0, 300) : '';
	const message = text && !text.startsWith('<') ? text : `ReelSDK answered with HTTP ${statusCode}`;
	return { error: { code: `HTTP_${statusCode}`, message } };
}

function retryAfterSeconds(headers: Record<string, string>): number | undefined {
	const value = headers['retry-after'];
	if (value === undefined) return undefined;
	if (/^\d+(\.\d+)?$/.test(value.trim())) return Math.ceil(Number(value));
	const date = Date.parse(value);
	return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}
