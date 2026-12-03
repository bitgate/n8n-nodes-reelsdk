import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReelSdk } from '../nodes/ReelSdk/ReelSdk.node';
import { FakeApi, apiError, executeContext, job, ok, running } from './helpers';

const execute = async (context: IExecuteFunctions) =>
	(await new ReelSdk().execute.call(context))[0];

const params = (overrides: IDataObject = {}): IDataObject => ({
	resource: 'short',
	operation: 'create',
	source: 'topic',
	topic: 'Why octopuses have three hearts',
	format: '',
	waitForCompletion: true,
	output: 'simplified',
	additionalFields: {},
	options: {},
	...overrides,
});

const failedJob = job({
	status: 'failed',
	outputs: {},
	error: { code: 'IMAGES_FAILED', message: 'Image generation failed' },
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Short > Create', () => {
	it('creates a short, waits for it and returns the links', async () => {
		const api = new FakeApi()
			.on('POST', '/v1/shorts', running())
			.on('GET', '/v1/jobs/job_abc123', running(), ok({ job: job() }));

		const [item] = await execute(executeContext({ params: params(), api }));

		const [create] = api.calls('POST', '/v1/shorts');
		expect(create.body).toEqual({ topic: 'Why octopuses have three hearts' });
		expect(create.qs).toEqual({ wait: 280 });
		expect(create.timeout).toBe(300_000);
		expect(create.headers['Idempotency-Key']).toMatch(/^n8n-shorts-auto-[0-9a-f]{40}$/);
		expect(create.headers['Reelsdk-Client']).toMatch(/^reelsdk-n8n\/\d+\.\d+\.\d+/);
		expect(create.headers['User-Agent']).toBe(create.headers['Reelsdk-Client']);

		const polls = api.calls('GET', '/v1/jobs/job_abc123');
		expect(polls).toHaveLength(2);
		expect(polls[0].qs).toEqual({ wait: 280 });

		expect(item.json).toEqual({
			id: 'job_abc123',
			status: 'succeeded',
			video_url: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4?sig=1',
			poster_url: 'https://api.reelsdk.com/f/out/job_abc123/poster.jpg?sig=1',
			title: 'Octopus hearts',
			post_caption: 'Three hearts!',
			duration_s: 31.2,
			cost_usd: 0.3,
			error: null,
		});
		expect(item.pairedItem).toEqual([{ item: 0 }]);
	});

	it('sends every field the user set', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', ok({ job: job() }));
		const context = executeContext({
			api,
			params: params({
				source: 'script',
				script: 'Octopuses have three hearts.',
				format: 'scary-story',
				additionalFields: {
					visualTopic: 'Deep sea creatures',
					durationS: 60,
					aspect: '1:1',
					style: 'anime',
					voice: 'diana',
					music: 'dark',
					captions: 'karaoke',
					captionHighlightColor: '#3ddcff',
					captionMaxWords: 4,
					webhookUrl: 'https://example.com/hook',
				},
			}),
		});

		await execute(context);

		expect(api.calls('POST', '/v1/shorts')[0].body).toEqual({
			script: 'Octopuses have three hearts.',
			topic: 'Deep sea creatures',
			format: 'scary-story',
			aspect: '1:1',
			style: 'anime',
			language: 'es',
			voice: 'diana',
			music: 'dark',
			captions: { preset: 'karaoke', highlight_color: '#3DDCFF', max_words: 4 },
			webhook_url: 'https://example.com/hook',
		});
	});

	it('turns captions off and keeps the chosen language', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', ok({ job: job() }));
		await execute(
			executeContext({
				api,
				params: params({ additionalFields: { captions: 'off', language: 'fr', durationS: 30 } }),
			}),
		);

		expect(api.calls('POST', '/v1/shorts')[0].body).toEqual({
			topic: 'Why octopuses have three hearts',
			duration_s: 30,
			language: 'fr',
			captions: false,
		});
	});

	it('returns the queued job right away when not waiting', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', {
			statusCode: 202,
			body: { job: job({ status: 'queued', stage: null, outputs: {} }) },
		});

		const [item] = await execute(
			executeContext({ api, params: params({ waitForCompletion: false }) }),
		);

		expect(api.calls('POST', '/v1/shorts')[0].qs).toEqual({ wait: 0 });
		expect(api.calls('GET', /\/v1\/jobs\//)).toHaveLength(0);
		expect(item.json).toMatchObject({ id: 'job_abc123', status: 'queued', stage: null });
	});

	it('returns the running job with a note once Max Wait runs out', async () => {
		let now = 1_000_000;
		vi.spyOn(Date, 'now').mockImplementation(() => now);
		const api = new FakeApi().on('POST', '/v1/shorts', (request) => {
			now += Number(request.qs.wait) * 1000;
			return running();
		});

		const [item] = await execute(
			executeContext({ api, params: params({ options: { maxWaitMinutes: 1 } }) }),
		);

		expect(api.calls('POST', '/v1/shorts')[0].qs).toEqual({ wait: 60 });
		expect(item.json).toMatchObject({ status: 'running', stage: 'rendering' });
		expect(item.json.note).toBe(
			'Not finished after 1 minute. The job keeps running: get it later with Job > Get.',
		);
	});

	it('fails the item with the API message when the render fails', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', running()).on('GET', '/v1/jobs/job_abc123', {
			statusCode: 500,
			body: { error: { ...failedJob.error, request_id: 'req_9' }, job: failedJob },
		});

		const error = await execute(executeContext({ api, params: params() })).catch((e) => e);

		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toBe('Image generation failed');
		expect(error.description).toContain('Failed jobs are free');
		expect(api.calls('GET', '/v1/jobs/job_abc123')).toHaveLength(1);
	});

	it('returns the failure as an item when Continue On Fail is on', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', {
			statusCode: 422,
			body: { error: failedJob.error, job: failedJob },
		});

		const [item] = await execute(executeContext({ api, params: params(), continueOnFail: true }));

		expect(item.json).toMatchObject({
			error: 'Image generation failed',
			error_code: 'IMAGES_FAILED',
			job_id: 'job_abc123',
		});
		expect(item.pairedItem).toEqual([{ item: 0 }]);
	});

	it('links to the one-click top-up when credit runs out', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/shorts',
			apiError(402, 'INSUFFICIENT_CREDIT', 'Not enough credit for this job', {
				balance_usd: 0.1,
				required_usd: 0.3,
				billing_url: 'https://reelsdk.com/dashboard/billing',
				top_up_url: 'https://reelsdk.com/top-up/tok_1',
			}),
		);

		const error = await execute(executeContext({ api, params: params() })).catch((e) => e);

		expect(error.message).toBe('Not enough credit for this job');
		expect(error.description).toBe('Top up in one click: https://reelsdk.com/top-up/tok_1');
	});

	it('falls back to the billing page without a top-up link', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/shorts',
			apiError(402, 'INSUFFICIENT_CREDIT', 'Not enough credit for this job', {
				billing_url: 'https://reelsdk.com/dashboard/billing',
			}),
		);

		const error = await execute(executeContext({ api, params: params() })).catch((e) => e);

		expect(error.description).toBe('Top up in one click: https://reelsdk.com/dashboard/billing');
	});

	it('maps the Unique ID to the idempotency key', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', ok({ job: job() }));
		await execute(
			executeContext({
				api,
				params: params(),
				items: [{ json: {} }, { json: {} }],
				itemParams: [
					{ options: { uniqueId: 'row42' } },
					{ options: { uniqueId: 'row 43 / sheet' } },
				],
			}),
		);

		const keys = api
			.calls('POST', '/v1/shorts')
			.map((request) => request.headers['Idempotency-Key']);
		expect(keys).toContain('n8n-shorts-row42');
		expect(keys).toContainEqual(expect.stringMatching(/^n8n-shorts-row_43_sheet-[0-9a-f]{32}$/));
	});

	it('says which job a reused Unique ID made', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/shorts',
			apiError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key reused', { job_id: 'job_first' }),
		);

		const error = await execute(
			executeContext({ api, params: params({ options: { uniqueId: 'row42' } }) }),
		).catch((e) => e);

		expect(error.message).toBe(
			'This Unique ID already made a different video in the last 24 hours (job_first).',
		);
	});

	it('marks a replayed video', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/shorts',
			ok({ job: job() }, { 'idempotent-replayed': 'true' }),
		);

		const [item] = await execute(
			executeContext({ api, params: params({ options: { uniqueId: 'row42' } }) }),
		);

		expect(item.json.replayed).toBe(true);
	});

	it('picks up its own job when a retried step hits its automatic key', async () => {
		const api = new FakeApi()
			.on(
				'POST',
				'/v1/shorts',
				apiError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key reused', { job_id: 'job_first' }),
			)
			.on('GET', '/v1/jobs/job_first', ok({ job: job({ id: 'job_first' }) }));

		const [item] = await execute(executeContext({ api, params: params() }));

		expect(item.json).toMatchObject({ id: 'job_first', status: 'succeeded', replayed: true });
	});

	it('waits out rate limits using Retry-After', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/shorts',
			apiError(429, 'RATE_LIMITED', 'Too many jobs running', {}, { 'retry-after': '10' }),
			ok({ job: job() }),
		);

		const [item] = await execute(executeContext({ api, params: params() }));

		expect(item.json.status).toBe('succeeded');
		expect(vi.mocked(sleep)).toHaveBeenCalledWith(10_000);
		expect(api.calls('POST', '/v1/shorts')).toHaveLength(2);
	});

	it('resends after a dropped connection with the same key', async () => {
		const reset = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
		const api = new FakeApi().on('POST', '/v1/shorts', reset, ok({ job: job() }));

		await execute(executeContext({ api, params: params() }));

		const [first, second] = api.calls('POST', '/v1/shorts');
		expect(second.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key']);
	});

	it('puts the chosen outputs on the item as binary', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', ok({ job: job() }));
		const downloads = new FakeApi()
			.on('GET', /video\.mp4$/, ok(Buffer.from('mp4'), { 'content-type': 'video/mp4' }))
			.on('GET', /poster\.jpg$/, ok(Buffer.from('jpg'), { 'content-type': 'image/jpeg' }));

		const [item] = await execute(
			executeContext({
				api,
				downloads,
				params: params({ options: { downloadOutputs: ['video', 'poster'] } }),
			}),
		);

		expect(item.binary?.data).toMatchObject({ fileName: 'job_abc123.mp4', mimeType: 'video/mp4' });
		expect(item.binary?.poster).toMatchObject({ fileName: 'job_abc123.jpg' });
		expect(Buffer.from(item.binary!.data.data, 'base64').toString()).toBe('mp4');
		expect(downloads.requests[0].headers.Authorization).toBeUndefined();
	});

	it('explains an expired file link', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', ok({ job: job() }));
		const downloads = new FakeApi().on('GET', /video\.mp4$/, {
			statusCode: 403,
			body: Buffer.from(''),
		});

		const error = await execute(
			executeContext({
				api,
				downloads,
				params: params({ options: { downloadOutputs: ['video'] } }),
			}),
		).catch((e) => e);

		expect(error.message).toBe(
			"This file link doesn't work anymore. Get the job again for fresh links.",
		);
	});

	it('needs a topic', async () => {
		const api = new FakeApi();
		const error = await execute(executeContext({ api, params: params({ topic: '  ' }) })).catch(
			(e) => e,
		);

		expect(error.message).toBe("Add a topic, or set 'Source' to 'Script'");
		expect(api.requests).toHaveLength(0);
	});

	it('returns raw jobs and selected fields', async () => {
		const api = new FakeApi().on('POST', '/v1/shorts', ok({ job: job() }));

		const [raw] = await execute(executeContext({ api, params: params({ output: 'raw' }) }));
		expect(raw.json).toMatchObject({
			id: 'job_abc123',
			video_url: expect.any(String),
			srt_url: expect.any(String),
			outputs: expect.any(Object),
			usage: { output_seconds: 31.2 },
		});

		const [selected] = await execute(
			executeContext({
				api,
				params: params({ output: 'selected', fields: ['video_url', 'title'] }),
			}),
		);
		expect(selected.json).toEqual({
			id: 'job_abc123',
			video_url: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4?sig=1',
			title: 'Octopus hearts',
		});
	});
});
