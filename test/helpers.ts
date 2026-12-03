import type {
	IBinaryData,
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestOptions,
	INode,
	INodeExecutionData,
	IWebhookFunctions,
} from 'n8n-workflow';
import { vi } from 'vitest';

import type { ReelSdkJob } from '../nodes/ReelSdk/transport/types';

export interface FakeResponse {
	statusCode: number;
	body?: unknown;
	headers?: Record<string, string>;
}

type Reply = FakeResponse | Error | ((request: RecordedRequest) => FakeResponse | Error);

export interface RecordedRequest {
	method: string;
	url: string;
	path: string;
	qs: IDataObject;
	body: unknown;
	headers: Record<string, string>;
	timeout?: number;
	options: IHttpRequestOptions;
}

interface Route {
	method: string;
	path: string | RegExp;
	replies: Reply[];
}

// We answer requests from routes in order, and the last reply of a route repeats
export class FakeApi {
	readonly requests: RecordedRequest[] = [];
	private readonly routes: Route[] = [];

	on(method: string, path: string | RegExp, ...replies: Reply[]): this {
		this.routes.push({ method, path, replies });
		return this;
	}

	calls(method: string, path: string | RegExp): RecordedRequest[] {
		return this.requests.filter(
			(request) => request.method === method && matchesPath(request.path, path),
		);
	}

	readonly credentialTypes: string[] = [];

	readonly authenticated = vi.fn(async (credentialType: string, options: IHttpRequestOptions) => {
		this.credentialTypes.push(credentialType);
		return await this.handle(options);
	});

	readonly handle = vi.fn(async (options: IHttpRequestOptions) => {
		const url = new URL(options.url);
		const request: RecordedRequest = {
			method: options.method ?? 'GET',
			url: options.url,
			path: url.pathname,
			qs: (options.qs ?? {}) as IDataObject,
			body: options.body,
			headers: (options.headers ?? {}) as Record<string, string>,
			timeout: options.timeout,
			options,
		};
		this.requests.push(request);

		const route = this.routes.find(
			(candidate) =>
				candidate.method === request.method && matchesPath(request.path, candidate.path),
		);
		if (!route) throw new Error(`No fake route for ${request.method} ${request.path}`);

		const reply = route.replies.length > 1 ? route.replies.shift()! : route.replies[0];
		const answer = typeof reply === 'function' ? reply(request) : reply;
		if (answer instanceof Error) throw answer;
		if (!options.returnFullResponse) {
			if (answer.statusCode >= 400 && !options.ignoreHttpStatusErrors) {
				throw new Error(`Request failed with status code ${answer.statusCode}`);
			}
			return answer.body;
		}
		return {
			statusCode: answer.statusCode,
			headers: answer.headers ?? {},
			body: answer.body ?? '',
			statusMessage: '',
		};
	});
}

function matchesPath(actual: string, expected: string | RegExp): boolean {
	return typeof expected === 'string' ? actual === expected : expected.test(actual);
}

export const node: INode = {
	id: 'node-1',
	name: 'ReelSDK',
	type: 'n8n-nodes-reelsdk.reelSdk',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

export const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

export function job(overrides: Partial<ReelSdkJob> = {}): ReelSdkJob {
	const id = overrides.id ?? 'job_abc123';
	return {
		id,
		op: 'shorts',
		status: 'succeeded',
		stage: null,
		created_at: '2026-12-03T12:00:00.000Z',
		finished_at: '2026-12-03T12:01:00.000Z',
		outputs: {
			video: `https://api.reelsdk.com/f/out/${id}/video.mp4?sig=1`,
			poster: `https://api.reelsdk.com/f/out/${id}/poster.jpg?sig=1`,
			srt: `https://api.reelsdk.com/f/out/${id}/captions.srt?sig=1`,
			vtt: `https://api.reelsdk.com/f/out/${id}/captions.vtt?sig=1`,
			transcript: `https://api.reelsdk.com/f/out/${id}/transcript.json?sig=1`,
		},
		result: { title: 'Octopus hearts', post_caption: 'Three hearts!', scenes: [] },
		duration_s: 31.2,
		error: null,
		usage: { output_seconds: 31.2 },
		cost_usd: 0.3,
		poll_url: `https://api.reelsdk.com/v1/jobs/${id}`,
		...overrides,
	} as ReelSdkJob;
}

export const ok = (body: unknown, headers: Record<string, string> = {}): FakeResponse => ({
	statusCode: 200,
	body,
	headers,
});

export const running = (overrides: Partial<ReelSdkJob> = {}): FakeResponse => ({
	statusCode: 202,
	body: { job: job({ status: 'running', stage: 'rendering', outputs: {}, ...overrides }) },
	headers: { 'retry-after': '5', location: 'https://api.reelsdk.com/v1/jobs/job_abc123' },
});

export const apiError = (
	statusCode: number,
	code: string,
	message: string,
	extra: IDataObject = {},
	headers: Record<string, string> = {},
): FakeResponse => ({
	statusCode,
	body: { error: { code, message, request_id: 'req_1', ...extra } },
	headers,
});

export function binaryFile(
	content: string | Buffer,
	fileName: string,
	mimeType: string,
): IBinaryData {
	const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
	return {
		data: buffer.toString('base64'),
		fileName,
		mimeType,
		fileExtension: fileName.split('.').pop(),
		bytes: buffer.length,
	} as IBinaryData;
}

interface ExecuteOptions {
	params: IDataObject;
	itemParams?: IDataObject[];
	items?: INodeExecutionData[];
	api: FakeApi;
	downloads?: FakeApi;
	continueOnFail?: boolean;
	streams?: Record<string, { size: number; chunks: Buffer[] }>;
	executionId?: string;
	runIndex?: number;
}

export function executeContext(options: ExecuteOptions): IExecuteFunctions {
	const items = options.items ?? [{ json: {} }];
	const downloads = options.downloads ?? new FakeApi();

	const parameter = (name: string, itemIndex: number, fallback?: unknown, extra?: IDataObject) => {
		const value = lookup({ ...options.params, ...(options.itemParams?.[itemIndex] ?? {}) }, name);
		if (value === undefined) {
			if (fallback === undefined) throw new Error(`Could not get parameter '${name}'`);
			return fallback;
		}
		if (extra?.extractValue && value && typeof value === 'object' && '__rl' in value) {
			return (value as IDataObject).value;
		}
		return value;
	};

	const context = {
		getNode: () => node,
		getInputData: () => items,
		getNodeParameter: vi.fn(parameter),
		getExecutionId: () => options.executionId ?? 'exec-1',
		getWorkflow: () => ({ id: 'wf-1', name: 'Shorts pipeline', active: true }),
		getWorkflowDataProxy: () => ({ $runIndex: options.runIndex ?? 0 }),
		getExecutionCancelSignal: () => undefined,
		continueOnFail: () => options.continueOnFail ?? false,
		logger,
		helpers: {
			httpRequestWithAuthentication: options.api.authenticated,
			httpRequest: downloads.handle,
			returnJsonArray: (data: IDataObject | IDataObject[]) =>
				(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
			assertBinaryData: (itemIndex: number, field: string) => {
				const binary = items[itemIndex]?.binary?.[field];
				if (!binary) throw new Error(`No binary field '${field}'`);
				return binary;
			},
			getBinaryDataBuffer: async (itemIndex: number, field: string) =>
				Buffer.from(items[itemIndex].binary![field].data, 'base64'),
			getBinaryStream: async (id: string) => streamOf(options.streams![id].chunks),
			getBinaryMetadata: async (id: string) => ({ fileSize: options.streams![id].size }),
			binaryToBuffer: async (body: Buffer | AsyncIterable<Uint8Array>) => toBuffer(body),
			prepareBinaryData: async (
				body: Buffer | AsyncIterable<Uint8Array>,
				fileName?: string,
				mimeType?: string,
			) => {
				const buffer = await toBuffer(body);
				return {
					data: buffer.toString('base64'),
					fileName,
					mimeType: mimeType ?? 'application/octet-stream',
					fileExtension: fileName?.split('.').pop(),
					fileSize: String(buffer.length),
				} as IBinaryData;
			},
		},
	};
	return context as unknown as IExecuteFunctions;
}

interface HookOptions {
	params: IDataObject;
	api: FakeApi;
	webhookUrl?: string;
	staticData?: IDataObject;
}

export function hookContext(options: HookOptions): IHookFunctions {
	const staticData = options.staticData ?? {};
	const context = {
		getNode: () => ({ ...node, name: 'ReelSDK Trigger', type: 'n8n-nodes-reelsdk.reelSdkTrigger' }),
		getNodeParameter: (name: string, fallback?: unknown) => options.params[name] ?? fallback,
		getNodeWebhookUrl: () => options.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getWorkflowStaticData: () => staticData,
		getWorkflow: () => ({ id: 'wf-1', name: 'Post finished videos', active: true }),
		logger,
		helpers: { httpRequestWithAuthentication: options.api.authenticated },
	};
	return context as unknown as IHookFunctions;
}

interface WebhookOptions {
	params: IDataObject;
	api?: FakeApi;
	staticData?: IDataObject;
	headers: Record<string, string>;
	rawBody?: Buffer;
	body: unknown;
	mode?: 'webhook' | 'manual';
}

export function webhookContext(options: WebhookOptions) {
	const response = { status: vi.fn(), json: vi.fn() };
	response.status.mockReturnValue(response);

	const context = {
		getNode: () => ({ ...node, name: 'ReelSDK Trigger', type: 'n8n-nodes-reelsdk.reelSdkTrigger' }),
		getNodeParameter: (name: string, fallback?: unknown) => options.params[name] ?? fallback,
		getWorkflowStaticData: () => options.staticData ?? {},
		getMode: () => options.mode ?? 'webhook',
		getHeaderData: () => options.headers,
		getBodyData: () => options.body,
		getRequestObject: () => ({ rawBody: options.rawBody }),
		getResponseObject: () => response,
		logger,
		helpers: {
			httpRequestWithAuthentication: (options.api ?? new FakeApi()).authenticated,
			returnJsonArray: (data: IDataObject | IDataObject[]) =>
				(Array.isArray(data) ? data : [data]).map((json) => ({ json })),
		},
	};
	return { context: context as unknown as IWebhookFunctions, response };
}

function lookup(source: IDataObject, path: string): unknown {
	let current: unknown = source;
	for (const key of path.split('.')) {
		if (current === null || typeof current !== 'object') return undefined;
		current = (current as IDataObject)[key];
	}
	return current;
}

async function toBuffer(body: Buffer | AsyncIterable<Uint8Array>): Promise<Buffer> {
	if (Buffer.isBuffer(body)) return body;
	const chunks: Buffer[] = [];
	for await (const chunk of body) chunks.push(Buffer.from(chunk));
	return Buffer.concat(chunks);
}

async function* streamOf(chunks: Buffer[]): AsyncGenerator<Buffer> {
	yield* chunks;
}
