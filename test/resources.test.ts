import type { IDataObject, IExecuteFunctions, ILoadOptionsFunctions } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { ReelSdk } from '../nodes/ReelSdk/ReelSdk.node';
import { getFormats, searchJobs } from '../nodes/ReelSdk/methods';
import {
	FakeApi,
	apiError,
	binaryFile,
	executeContext,
	job,
	logger,
	node,
	ok,
	running,
} from './helpers';

const execute = async (context: IExecuteFunctions) =>
	(await new ReelSdk().execute.call(context))[0];

describe('Job > Get', () => {
	const params = (overrides: IDataObject = {}): IDataObject => ({
		resource: 'job',
		operation: 'get',
		jobId: { __rl: true, mode: 'id', value: 'job_abc123' },
		waitForCompletion: false,
		output: 'simplified',
		options: {},
		...overrides,
	});

	it('gets a job without waiting', async () => {
		const api = new FakeApi().on('GET', '/v1/jobs/job_abc123', running());

		const [item] = await execute(executeContext({ api, params: params() }));

		expect(api.calls('GET', '/v1/jobs/job_abc123')[0].qs).toEqual({ wait: 0 });
		expect(item.json).toMatchObject({ id: 'job_abc123', status: 'running', stage: 'rendering' });
	});

	it('waits for the job when asked', async () => {
		const api = new FakeApi().on('GET', '/v1/jobs/job_abc123', running(), ok({ job: job() }));

		const [item] = await execute(
			executeContext({ api, params: params({ waitForCompletion: true }) }),
		);

		const polls = api.calls('GET', '/v1/jobs/job_abc123');
		expect(polls.map((request) => request.qs.wait)).toEqual([280, 280]);
		expect(item.json.status).toBe('succeeded');
	});

	it('returns a failed job as data', async () => {
		const failed = job({
			status: 'failed',
			error: { code: 'TTS_FAILED', message: 'Voice failed' },
		});
		const api = new FakeApi().on('GET', '/v1/jobs/job_abc123', {
			statusCode: 500,
			body: { error: failed.error, job: failed },
		});

		const [item] = await execute(executeContext({ api, params: params() }));

		expect(item.json).toMatchObject({
			status: 'failed',
			error: { code: 'TTS_FAILED', message: 'Voice failed' },
		});
	});

	it('finds the job ID inside a pasted link', async () => {
		const api = new FakeApi().on(
			'GET',
			'/v1/jobs/job_xyz789',
			ok({ job: job({ id: 'job_xyz789' }) }),
		);

		await execute(
			executeContext({
				api,
				params: params({
					jobId: { __rl: true, mode: 'id', value: 'https://api.reelsdk.com/v1/jobs/job_xyz789' },
				}),
			}),
		);

		expect(api.calls('GET', '/v1/jobs/job_xyz789')).toHaveLength(1);
	});

	it('refuses something that is not a job ID', async () => {
		const error = await execute(
			executeContext({
				api: new FakeApi(),
				params: params({ jobId: { __rl: true, mode: 'id', value: 'hello' } }),
			}),
		).catch((e) => e);

		expect(error.message).toBe("'hello' isn't a ReelSDK job ID");
	});

	it('says when a job does not exist', async () => {
		const api = new FakeApi().on(
			'GET',
			'/v1/jobs/job_abc123',
			apiError(404, 'NOT_FOUND', 'No job job_abc123'),
		);

		const error = await execute(executeContext({ api, params: params() })).catch((e) => e);

		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toBe('No job job_abc123');
	});
});

describe('Job > Get Many', () => {
	const params = (overrides: IDataObject = {}): IDataObject => ({
		resource: 'job',
		operation: 'getAll',
		returnAll: false,
		limit: 3,
		filters: {},
		output: 'simplified',
		...overrides,
	});

	it('pages through jobs up to the limit with filters', async () => {
		const api = new FakeApi().on(
			'GET',
			'/v1/jobs',
			ok({ jobs: [job({ id: 'job_1' }), job({ id: 'job_2' })], next_cursor: 'c2' }),
			ok({ jobs: [job({ id: 'job_3' }), job({ id: 'job_4' })], next_cursor: 'c3' }),
		);

		const items = await execute(
			executeContext({
				api,
				params: params({ filters: { status: 'succeeded', op: 'shorts', scope: 'key' } }),
			}),
		);

		expect(items.map((item) => item.json.id)).toEqual(['job_1', 'job_2', 'job_3']);
		const [first, second] = api.calls('GET', '/v1/jobs');
		expect(first.qs).toEqual({ limit: 3, status: 'succeeded', op: 'shorts', scope: 'key' });
		expect(second.qs).toEqual({
			limit: 1,
			status: 'succeeded',
			op: 'shorts',
			scope: 'key',
			cursor: 'c2',
		});
	});

	it('returns every job when asked', async () => {
		const api = new FakeApi().on(
			'GET',
			'/v1/jobs',
			ok({ jobs: [job({ id: 'job_1' })], next_cursor: 'c2' }),
			ok({ jobs: [job({ id: 'job_2' })], next_cursor: null }),
		);

		const items = await execute(executeContext({ api, params: params({ returnAll: true }) }));

		expect(items).toHaveLength(2);
		expect(api.calls('GET', '/v1/jobs')[0].qs).toEqual({ limit: 100 });
	});
});

describe('File', () => {
	it('uploads binary data and returns the link', async () => {
		const api = new FakeApi().on('POST', '/v1/uploads', {
			statusCode: 201,
			body: {
				url: 'https://api.reelsdk.com/f/in/rand/clip.mp4',
				bytes: 3,
				content_type: 'video/mp4',
				expires_at: '2026-12-10T12:00:00.000Z',
			},
		});

		const [item] = await execute(
			executeContext({
				api,
				params: { resource: 'file', operation: 'upload', binaryField: 'data', options: {} },
				items: [{ json: {}, binary: { data: binaryFile('mp4', 'clip.mp4', 'video/mp4') } }],
			}),
		);

		expect(item.json).toEqual({
			url: 'https://api.reelsdk.com/f/in/rand/clip.mp4',
			bytes: 3,
			content_type: 'video/mp4',
			expires_at: '2026-12-10T12:00:00.000Z',
		});
	});

	it('uploads big files in parts', async () => {
		const size = 100 * 1024 * 1024 + 6;
		const api = new FakeApi()
			.on('POST', '/v1/uploads/multipart', {
				statusCode: 201,
				body: { upload_id: 'up_1', url: 'u', part_size: 4, parts: 2, expires_at: 'x' },
			})
			.on('PUT', /\/v1\/uploads\/multipart\/up_1\/\d+$/, (request) =>
				ok({
					part: Number(request.path.split('/').pop()),
					etag: `e${request.path.split('/').pop()}`,
				}),
			)
			.on('POST', '/v1/uploads/multipart/up_1/complete', {
				statusCode: 201,
				body: { url: 'https://api.reelsdk.com/f/in/rand/big.mp4', bytes: size },
			});
		const big = { ...binaryFile('', 'big.mp4', 'video/mp4'), id: 'fs:big', bytes: size };

		const [item] = await execute(
			executeContext({
				api,
				params: { resource: 'file', operation: 'upload', binaryField: 'data', options: {} },
				items: [{ json: {}, binary: { data: big } }],
				streams: { 'fs:big': { size, chunks: [Buffer.from('abc'), Buffer.from('defgh')] } },
			}),
		);

		expect(api.calls('POST', '/v1/uploads/multipart')[0].qs).toEqual({
			filename: 'big.mp4',
			bytes: size,
		});
		const parts = api.calls('PUT', /multipart\/up_1\//);
		expect(parts.map((request) => (request.body as Buffer).toString())).toEqual(['abcd', 'efgh']);
		expect(api.calls('POST', '/v1/uploads/multipart/up_1/complete')[0].body).toEqual({
			parts: [
				{ part: 1, etag: 'e1' },
				{ part: 2, etag: 'e2' },
			],
		});
		expect(item.json.url).toBe('https://api.reelsdk.com/f/in/rand/big.mp4');
	});

	it('cleans up a failed upload in parts', async () => {
		const size = 100 * 1024 * 1024 + 1;
		const api = new FakeApi()
			.on('POST', '/v1/uploads/multipart', {
				statusCode: 201,
				body: { upload_id: 'up_2', url: 'u', part_size: 4, parts: 1, expires_at: 'x' },
			})
			.on('PUT', /multipart\/up_2\//, apiError(400, 'INVALID_REQUEST', 'Part too small'))
			.on('DELETE', '/v1/uploads/multipart/up_2', { statusCode: 204 });

		const error = await execute(
			executeContext({
				api,
				params: { resource: 'file', operation: 'upload', binaryField: 'data', options: {} },
				items: [
					{
						json: {},
						binary: {
							data: { ...binaryFile('', 'big.mp4', 'video/mp4'), id: 'fs:b', bytes: size },
						},
					},
				],
				streams: { 'fs:b': { size, chunks: [Buffer.from('abc')] } },
			}),
		).catch((e) => e);

		expect(error.message).toBe('Part too small');
		expect(api.calls('DELETE', '/v1/uploads/multipart/up_2')).toHaveLength(1);
	});

	it('downloads a file and keeps the item data', async () => {
		const downloads = new FakeApi().on(
			'GET',
			'/f/out/job_abc123/video.mp4',
			ok(Buffer.from('mp4'), { 'content-type': 'video/mp4; charset=binary' }),
		);

		const [item] = await execute(
			executeContext({
				api: new FakeApi(),
				downloads,
				params: {
					resource: 'file',
					operation: 'download',
					url: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4?sig=1',
					binaryPropertyName: 'video',
					options: {},
				},
				items: [{ json: { row: 7 }, binary: { image: binaryFile('png', 'a.png', 'image/png') } }],
			}),
		);

		expect(item.json).toEqual({ row: 7 });
		expect(Object.keys(item.binary ?? {})).toEqual(['image', 'video']);
		expect(item.binary?.video).toMatchObject({ fileName: 'video.mp4', mimeType: 'video/mp4' });
	});

	it('retries a download after a server hiccup', async () => {
		const downloads = new FakeApi().on(
			'GET',
			'/f/out/job_abc123/video.mp4',
			{ statusCode: 502, body: Buffer.from('<html>bad gateway</html>') },
			ok(Buffer.from('mp4'), { 'content-type': 'video/mp4' }),
		);

		const [item] = await execute(
			executeContext({
				api: new FakeApi(),
				downloads,
				params: {
					resource: 'file',
					operation: 'download',
					url: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4',
					binaryPropertyName: 'data',
					options: { fileName: 'octopus.mp4' },
				},
			}),
		);

		expect(downloads.requests).toHaveLength(2);
		expect(item.binary?.data.fileName).toBe('octopus.mp4');
	});
});

describe('Account > Get', () => {
	it('returns the account, key and balance', async () => {
		const me = {
			key: { id: 'key_1', label: 'n8n', prefix: 'rsdk_live_abc' },
			account: { id: 'acct_1', email: 'a@example.com', name: 'A', workspace_name: 'A' },
			balance_usd: 12.5,
			available_usd: 12.2,
			billing_url: 'https://reelsdk.com/dashboard/billing',
		};
		const api = new FakeApi().on('GET', '/v1/me', ok(me));

		const [item] = await execute(
			executeContext({ api, params: { resource: 'account', operation: 'get' } }),
		);

		expect(item.json).toEqual(me);
		expect(api.credentialTypes).toEqual(['reelSdkApi']);
	});

	it('explains a rejected API key', async () => {
		const api = new FakeApi().on('GET', '/v1/me', apiError(401, 'UNAUTHORIZED', 'Invalid API key'));

		const error = await execute(
			executeContext({ api, params: { resource: 'account', operation: 'get' } }),
		).catch((e) => e);

		expect(error.message).toBe('ReelSDK rejected the API key');
		expect(error.description).toContain('https://reelsdk.com/dashboard/keys');
	});
});

describe('Lists', () => {
	const loadContext = (downloads: FakeApi, api = new FakeApi()) =>
		({
			getNode: () => node,
			logger,
			helpers: { httpRequest: downloads.handle, httpRequestWithAuthentication: api.authenticated },
		}) as unknown as ILoadOptionsFunctions;

	it('lists the live formats', async () => {
		const formats = new FakeApi().on(
			'GET',
			'/shorts/formats.json',
			ok({
				formats: [
					{ id: 'scary-story', name: 'Scary story', description: 'A creepy story' },
					{ id: 'old', name: 'Old', description: 'Gone', retired: true },
				],
			}),
		);

		const options = await getFormats.call(loadContext(formats));

		expect(options).toEqual([
			{ name: 'None', value: '', description: 'Set the style, voice and music yourself' },
			{ name: 'Scary Story', value: 'scary-story', description: 'A creepy story' },
		]);
	});

	it('falls back to the built-in formats', async () => {
		const formats = new FakeApi().on('GET', '/shorts/formats.json', new Error('offline'));

		const options = await getFormats.call(loadContext(formats));

		expect(options).toHaveLength(10);
		expect(options.map((option) => option.value)).toContain('true-crime');
	});

	it('lists recent jobs for picking one', async () => {
		const api = new FakeApi().on(
			'GET',
			'/v1/jobs',
			ok({ jobs: [job({ id: 'job_1' })], next_cursor: 'c2' }),
		);

		const result = await searchJobs.call(loadContext(new FakeApi(), api));

		expect(result).toEqual({
			results: [
				{
					name: 'Short: Octopus hearts (succeeded, 2026-12-03 12:00)',
					value: 'job_1',
					url: 'https://reelsdk.com/dashboard/jobs/job_1',
				},
			],
			paginationToken: 'c2',
		});
	});
});
