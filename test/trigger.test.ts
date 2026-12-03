import type { IDataObject, IHookFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { signPayload } from '../nodes/ReelSdk/transport/signature';
import { ReelSdkTrigger } from '../nodes/ReelSdkTrigger/ReelSdkTrigger.node';
import { FakeApi, apiError, hookContext, job, logger, ok, webhookContext } from './helpers';

const URL = 'https://n8n.example.com/webhook/abc/webhook';
const SECRET = 'whsec_example_signing_value';
const trigger = new ReelSdkTrigger();
const hooks = trigger.webhookMethods.default;

const params = (overrides: IDataObject = {}): IDataObject => ({
	events: ['job.succeeded'],
	ops: [],
	scope: 'account',
	simplify: true,
	...overrides,
});

const subscription = (overrides: IDataObject = {}) => ({
	id: 'wh_1',
	url: URL,
	events: ['job.succeeded'],
	ops: null,
	scope: 'account',
	description: 'n8n: Post finished videos',
	key_id: 'key_1',
	status: 'active',
	created_at: '2026-12-03T12:00:00.000Z',
	...overrides,
});

const call = async (
	method: 'checkExists' | 'create' | 'delete',
	context: IHookFunctions,
): Promise<boolean> => await hooks[method].call(context);

describe('ReelSDK Trigger webhook setup', () => {
	it('subscribes and keeps the secret', async () => {
		const staticData: IDataObject = {};
		const api = new FakeApi().on('POST', '/v1/webhooks', {
			statusCode: 201,
			body: subscription({ ops: ['shorts'], scope: 'key', secret: SECRET }),
		});

		const created = await call(
			'create',
			hookContext({ api, staticData, params: params({ ops: ['shorts'], scope: 'key' }) }),
		);

		expect(created).toBe(true);
		expect(api.calls('POST', '/v1/webhooks')[0].body).toEqual({
			url: URL,
			events: ['job.succeeded'],
			ops: ['shorts'],
			scope: 'key',
			description: 'n8n: Post finished videos',
		});
		expect(staticData).toEqual({ webhookId: 'wh_1', webhookSecret: SECRET });
	});

	it('leaves out job types when listening to all of them', async () => {
		const api = new FakeApi().on('POST', '/v1/webhooks', {
			statusCode: 201,
			body: subscription({ secret: SECRET }),
		});

		await call(
			'create',
			hookContext({ api, params: params({ events: ['job.succeeded', 'job.failed'] }) }),
		);

		expect(api.calls('POST', '/v1/webhooks')[0].body).toEqual({
			url: URL,
			events: ['job.succeeded', 'job.failed'],
			scope: 'account',
			description: 'n8n: Post finished videos',
		});
	});

	it('explains that n8n needs a public https address', async () => {
		const api = new FakeApi();
		const error = await call(
			'create',
			hookContext({
				api,
				params: params(),
				webhookUrl: 'http://localhost:5678/webhook/abc/webhook',
			}),
		).catch((e) => e);

		expect(error).toBeInstanceOf(NodeOperationError);
		expect(error.message).toBe('ReelSDK needs a public https address to send events to');
		expect(error.description).toContain('http://localhost:5678/webhook/abc/webhook');
		expect(api.requests).toHaveLength(0);
	});

	it('turns a rejected address into the same explanation', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/webhooks',
			apiError(400, 'INVALID_REQUEST', 'url must be https on a public host', {
				issues: [{ path: 'url', message: 'must be a public host' }],
			}),
		);

		const error = await call('create', hookContext({ api, params: params() })).catch((e) => e);

		expect(error.message).toBe('ReelSDK needs a public https address to send events to');
		expect(error.description).toContain('ReelSDK said: url must be https on a public host.');
	});

	it('refuses a subscription without a secret', async () => {
		const api = new FakeApi().on('POST', '/v1/webhooks', { statusCode: 201, body: subscription() });

		const error = await call('create', hookContext({ api, params: params() })).catch((e) => e);

		expect(error.message).toBe('ReelSDK made the webhook but sent no ID or secret');
	});

	it('keeps a matching subscription and clears out extras on the same address', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };
		const api = new FakeApi()
			.on(
				'GET',
				'/v1/webhooks',
				ok({
					webhooks: [
						subscription(),
						subscription({ id: 'wh_old' }),
						subscription({ id: 'wh_other', url: 'https://elsewhere.example.com/hook' }),
					],
				}),
			)
			.on('DELETE', /\/v1\/webhooks\//, { statusCode: 204 });

		const exists = await call('checkExists', hookContext({ api, staticData, params: params() }));

		expect(exists).toBe(true);
		expect(api.calls('DELETE', /\/v1\/webhooks\//).map((request) => request.path)).toEqual([
			'/v1/webhooks/wh_old',
		]);
		expect(staticData).toEqual({ webhookId: 'wh_1', webhookSecret: SECRET });
	});

	it.each([
		['disabled', subscription({ status: 'disabled', disabled_reason: 'endpoint returned 410' })],
		['changed', subscription({ events: ['job.succeeded', 'job.failed'] })],
		['narrowed', subscription({ ops: ['captions'] })],
	])('replaces a %s subscription', async (_label, current) => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };
		const api = new FakeApi()
			.on('GET', '/v1/webhooks', ok({ webhooks: [current] }))
			.on('DELETE', '/v1/webhooks/wh_1', { statusCode: 204 });

		const exists = await call('checkExists', hookContext({ api, staticData, params: params() }));

		expect(exists).toBe(false);
		expect(api.calls('DELETE', '/v1/webhooks/wh_1')).toHaveLength(1);
		expect(staticData).toEqual({});
	});

	it('treats every job type as all job types', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };
		const api = new FakeApi().on(
			'GET',
			'/v1/webhooks',
			ok({ webhooks: [subscription({ ops: ['shorts', 'slideshow', 'captions', 'ffmpeg'] })] }),
		);

		const exists = await call('checkExists', hookContext({ api, staticData, params: params() }));

		expect(exists).toBe(true);
	});

	it('starts over when the secret is lost', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1' };
		const api = new FakeApi()
			.on('GET', '/v1/webhooks', ok({ webhooks: [subscription()] }))
			.on('DELETE', '/v1/webhooks/wh_1', { statusCode: 204 });

		expect(await call('checkExists', hookContext({ api, staticData, params: params() }))).toBe(
			false,
		);
		expect(api.calls('DELETE', '/v1/webhooks/wh_1')).toHaveLength(1);
	});

	it('deletes its subscriptions and forgets them', async () => {
		const staticData: IDataObject = {
			webhookId: 'wh_1',
			webhookSecret: SECRET,
			recentDeliveries: ['job_1:succeeded'],
		};
		const api = new FakeApi()
			.on('GET', '/v1/webhooks', ok({ webhooks: [subscription(), subscription({ id: 'wh_2' })] }))
			.on('DELETE', '/v1/webhooks/wh_1', apiError(404, 'NOT_FOUND', 'No webhook wh_1'))
			.on('DELETE', '/v1/webhooks/wh_2', { statusCode: 204 });

		expect(await call('delete', hookContext({ api, staticData, params: params() }))).toBe(true);
		expect(api.calls('DELETE', /\/v1\/webhooks\//)).toHaveLength(2);
		expect(staticData).toEqual({});
	});

	it('still deletes the known subscription when listing fails', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };
		const api = new FakeApi()
			.on('GET', '/v1/webhooks', apiError(401, 'UNAUTHORIZED', 'Invalid API key'))
			.on('DELETE', '/v1/webhooks/wh_1', { statusCode: 204 });

		expect(await call('delete', hookContext({ api, staticData, params: params() }))).toBe(true);
		expect(api.calls('DELETE', '/v1/webhooks/wh_1')).toHaveLength(1);
		expect(logger.warn).toHaveBeenCalled();
	});

	it('reports a failed delete', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };
		const api = new FakeApi()
			.on('GET', '/v1/webhooks', ok({ webhooks: [] }))
			.on('DELETE', '/v1/webhooks/wh_1', apiError(401, 'UNAUTHORIZED', 'Invalid API key'));

		expect(await call('delete', hookContext({ api, staticData, params: params() }))).toBe(false);
		expect(staticData.webhookId).toBe('wh_1');
		expect(logger.error).toHaveBeenCalled();
	});
});

describe('ReelSDK Trigger deliveries', () => {
	const delivered = job({ op: 'shorts' });
	const body = JSON.stringify(delivered);
	const now = () => Math.floor(Date.now() / 1000);

	const headers = (overrides: Record<string, string> = {}) => ({
		'content-type': 'application/json',
		'reelsdk-event': 'job.succeeded',
		'reelsdk-webhook-id': 'wh_1',
		'reelsdk-job-id': delivered.id,
		'reelsdk-attempt': '1',
		'idempotency-key': `${delivered.id}:succeeded`,
		'reelsdk-signature': signPayload(SECRET, body, now()),
		...overrides,
	});

	const deliver = async (
		options: {
			params?: IDataObject;
			headers?: Record<string, string>;
			staticData?: IDataObject;
			rawBody?: Buffer | null;
			mode?: 'webhook' | 'manual';
		} = {},
	) => {
		const { context, response } = webhookContext({
			params: options.params ?? params(),
			staticData: options.staticData ?? { webhookId: 'wh_1', webhookSecret: SECRET },
			headers: options.headers ?? headers(),
			rawBody: options.rawBody === null ? undefined : (options.rawBody ?? Buffer.from(body)),
			body: JSON.parse(body),
			mode: options.mode,
		});
		return { result: await trigger.webhook.call(context), response };
	};

	it('starts the workflow with the finished video', async () => {
		const { result } = await deliver();

		expect(result.workflowData).toEqual([
			[
				{
					json: {
						event: 'job.succeeded',
						id: 'job_abc123',
						status: 'succeeded',
						video_url: delivered.outputs!.video,
						poster_url: delivered.outputs!.poster,
						title: 'Octopus hearts',
						post_caption: 'Three hearts!',
						duration_s: 31.2,
						cost_usd: 0.3,
						error: null,
					},
				},
			],
		]);
	});

	it('returns the raw job when not simplifying', async () => {
		const { result } = await deliver({ params: params({ simplify: false }) });

		expect(result.workflowData?.[0][0].json).toMatchObject({
			event: 'job.succeeded',
			outputs: delivered.outputs,
			usage: delivered.usage,
			srt_url: delivered.outputs!.srt,
		});
	});

	it.each([
		[
			'a wrong signature',
			{ headers: headers({ 'reelsdk-signature': signPayload('whsec_wrong', body, now()) }) },
		],
		[
			'an old signature',
			{ headers: headers({ 'reelsdk-signature': signPayload(SECRET, body, now() - 600) }) },
		],
		['no signature', { headers: headers({ 'reelsdk-signature': '' }) }],
		['no stored secret', { staticData: { webhookId: 'wh_1' } }],
		['a changed body', { rawBody: Buffer.from(body.replace('Octopus', 'Squid')) }],
	])('rejects a delivery with %s', async (_label, options) => {
		const { result, response } = await deliver(options);

		expect(result).toEqual({ noWebhookResponse: true });
		expect(response.status).toHaveBeenCalledWith(401);
		expect(response.json).toHaveBeenCalledWith({ error: 'Signature check failed' });
	});

	it('checks the parsed body when n8n keeps no raw body', async () => {
		const { result } = await deliver({ rawBody: null });

		expect(result.workflowData).toHaveLength(1);
	});

	it('ignores events and job types it does not listen to', async () => {
		const failedEvent = await deliver({ headers: headers({ 'reelsdk-event': 'job.failed' }) });
		expect(failedEvent.result).toEqual({ webhookResponse: { received: true } });

		const otherType = await deliver({ params: params({ ops: ['captions'] }) });
		expect(otherType.result).toEqual({ webhookResponse: { received: true } });
	});

	it('runs a redelivered job only once in production', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };

		const first = await deliver({ staticData });
		const again = await deliver({ staticData, headers: headers({ 'reelsdk-attempt': '2' }) });

		expect(first.result.workflowData).toHaveLength(1);
		expect(again.result).toEqual({ webhookResponse: { received: true } });
		expect(staticData.recentDeliveries).toEqual(['job_abc123:succeeded']);
	});

	it('remembers only the latest deliveries', async () => {
		const recent = Array.from({ length: 100 }, (_, index) => `job_${index}:succeeded`);
		const staticData: IDataObject = {
			webhookId: 'wh_1',
			webhookSecret: SECRET,
			recentDeliveries: recent,
		};

		await deliver({ staticData });

		const remembered = staticData.recentDeliveries as string[];
		expect(remembered).toHaveLength(100);
		expect(remembered[0]).toBe('job_1:succeeded');
		expect(remembered.at(-1)).toBe('job_abc123:succeeded');
	});

	it('lets test events through every time', async () => {
		const staticData: IDataObject = { webhookId: 'wh_1', webhookSecret: SECRET };

		await deliver({ staticData, mode: 'manual' });
		const again = await deliver({ staticData, mode: 'manual' });

		expect(again.result.workflowData).toHaveLength(1);
		expect(staticData.recentDeliveries).toBeUndefined();
	});
});
