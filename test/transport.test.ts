import type { IExecuteFunctions } from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReelSdkApi } from '../credentials/ReelSdkApi.credentials';
import { formatSeconds } from '../nodes/ReelSdk/transport/errors';
import { automaticKey, keyFromUniqueId } from '../nodes/ReelSdk/transport/idempotency';
import { apiRequest } from '../nodes/ReelSdk/transport/request';
import { signPayload, verifySignature } from '../nodes/ReelSdk/transport/signature';
import { FakeApi, apiError, executeContext, ok } from './helpers';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Unique ID keys', () => {
	it('keeps a valid ID readable', () => {
		expect(keyFromUniqueId('shorts', 'row-42')).toBe('n8n-shorts-row-42');
	});

	it('hashes what does not fit the key format', () => {
		const key = keyFromUniqueId('captions', 'Ünïcode file name.mp4');
		expect(key).toMatch(/^n8n-captions-_n_code_file_name\.mp4-[0-9a-f]{32}$/);
		expect(key).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/);
	});

	it('hashes IDs that are too long and keeps them apart', () => {
		const long = 'a'.repeat(200);
		const key = keyFromUniqueId('shorts', long);
		expect(key.length).toBeLessThanOrEqual(128);
		expect(key).not.toBe(keyFromUniqueId('shorts', `${long}b`));
	});

	it('scopes keys to the job type', () => {
		expect(keyFromUniqueId('shorts', 'row-42')).not.toBe(keyFromUniqueId('slideshow', 'row-42'));
	});
});

describe('Automatic keys', () => {
	const context = (executionId: string, runIndex = 0) =>
		executeContext({ api: new FakeApi(), params: {}, executionId, runIndex });

	it('repeat for a retry of the same item', () => {
		expect(automaticKey(context('exec-1'), 'shorts', 0)).toBe(
			automaticKey(context('exec-1'), 'shorts', 0),
		);
	});

	it('differ per execution, loop run and item', () => {
		const keys = new Set([
			automaticKey(context('exec-1'), 'shorts', 0),
			automaticKey(context('exec-2'), 'shorts', 0),
			automaticKey(context('exec-1', 1), 'shorts', 0),
			automaticKey(context('exec-1'), 'shorts', 1),
		]);
		expect(keys.size).toBe(4);
	});

	it('are random without an execution', () => {
		const noExecution = { ...context('exec-1'), getExecutionId: () => '' } as IExecuteFunctions;
		expect(automaticKey(noExecution, 'shorts', 0)).not.toBe(automaticKey(noExecution, 'shorts', 0));
	});
});

describe('Signatures', () => {
	const body = '{"id":"job_1"}';

	it('accepts a fresh signature and any matching v1 value', () => {
		const header = signPayload('whsec_a', body, 1_000);
		expect(verifySignature('whsec_a', header, body, 1_100)).toBe(true);
		expect(verifySignature('whsec_a', `t=1000,v1=00ff,${header.split(',')[1]}`, body, 1_100)).toBe(
			true,
		);
	});

	it('rejects tampering, old timestamps and junk', () => {
		const header = signPayload('whsec_a', body, 1_000);
		expect(verifySignature('whsec_a', header, `${body} `, 1_000)).toBe(false);
		expect(verifySignature('whsec_a', header, body, 1_301)).toBe(false);
		expect(verifySignature('whsec_b', header, body, 1_000)).toBe(false);
		expect(verifySignature('whsec_a', 'v1=abc', body, 1_000)).toBe(false);
		expect(verifySignature('whsec_a', 't=1000,v1=zz', body, 1_000)).toBe(false);
		expect(verifySignature('whsec_a', undefined, body, 1_000)).toBe(false);
	});
});

describe('Requests', () => {
	const context = (api: FakeApi) => executeContext({ api, params: {} });

	it('waits out a busy API up to the retry budget, then reports it', async () => {
		const api = new FakeApi().on(
			'GET',
			'/v1/me',
			apiError(429, 'RATE_LIMITED', 'Too many requests', {}, { 'retry-after': '30' }),
		);
		let now = 0;
		vi.spyOn(Date, 'now').mockImplementation(() => now);
		vi.mocked(sleep).mockImplementation(async (ms) => {
			now += ms;
		});

		const error = await apiRequest(context(api), {
			method: 'GET',
			path: '/v1/me',
			retryBudgetMs: 100_000,
		}).catch((e) => e);

		expect(api.requests).toHaveLength(4);
		expect(error.code).toBe('RATE_LIMITED');
		expect(error.retryAfterS).toBe(30);
	});

	it('retries while an earlier identical request is still starting', async () => {
		const api = new FakeApi().on(
			'POST',
			'/v1/ffmpeg',
			apiError(409, 'IDEMPOTENCY_KEY_IN_USE', 'Still starting', {}, { 'retry-after': '1' }),
			ok({ job: { id: 'job_1' } }),
		);

		const response = await apiRequest(context(api), {
			method: 'POST',
			path: '/v1/ffmpeg',
			body: {},
		});

		expect(response.body).toEqual({ job: { id: 'job_1' } });
		expect(vi.mocked(sleep)).toHaveBeenCalledWith(1_000);
	});

	it('resends idempotent requests after server errors, but never creates without a key', async () => {
		const flaky = () =>
			new FakeApi().on(
				'GET',
				'/v1/me',
				{ statusCode: 502, body: '<html>Bad gateway</html>' },
				ok({ balance_usd: 1 }),
			);

		const resendable = flaky();
		await apiRequest(context(resendable), { method: 'GET', path: '/v1/me', resendable: true });
		expect(resendable.requests).toHaveLength(2);

		const once = flaky();
		const error = await apiRequest(context(once), { method: 'GET', path: '/v1/me' }).catch(
			(e) => e,
		);
		expect(once.requests).toHaveLength(1);
		expect(error.statusCode).toBe(502);
		expect(error.message).toBe('ReelSDK answered with HTTP 502');
	});

	it('gives up on a dead connection after a few tries', async () => {
		const refused = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
		const api = new FakeApi().on('GET', '/v1/me', refused);

		const error = await apiRequest(context(api), {
			method: 'GET',
			path: '/v1/me',
			resendable: true,
		}).catch((e) => e);

		expect(api.requests).toHaveLength(5);
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toBe('The service refused the connection - perhaps it is offline');
		expect(error.description).toContain('https://api.reelsdk.com');
	});

	it('stops when the execution is cancelled', async () => {
		const controller = new AbortController();
		const api = new FakeApi().on('GET', '/v1/me', () => {
			controller.abort();
			return apiError(429, 'RATE_LIMITED', 'Too many requests', {}, { 'retry-after': '5' });
		});

		const error = await apiRequest(context(api), {
			method: 'GET',
			path: '/v1/me',
			abortSignal: controller.signal,
		}).catch((e) => e);

		expect(error.name).toBe('RequestCancelledError');
		expect(api.requests).toHaveLength(1);
	});

	it('sends the client name and JSON by default', async () => {
		const api = new FakeApi().on('GET', '/v1/me', ok({}));

		await apiRequest(context(api), { method: 'GET', path: '/v1/me' });

		const [request] = api.requests;
		expect(request.url).toBe('https://api.reelsdk.com/v1/me');
		expect(request.options.json).toBe(true);
		expect(request.headers.Accept).toBe('application/json');
		expect(request.headers['Reelsdk-Client']).toMatch(/^reelsdk-n8n\//);
	});
});

describe('Messages', () => {
	it('formats waits for people', () => {
		expect(formatSeconds(1)).toBe('1 second');
		expect(formatSeconds(45)).toBe('45 seconds');
		expect(formatSeconds(600)).toBe('10 minutes');
		expect(formatSeconds(7_200 * 2)).toBe('4 hours');
	});
});

describe('Credential', () => {
	const credential = new ReelSdkApi();

	it('sends the key as a bearer token', () => {
		expect(credential.authenticate).toEqual({
			type: 'generic',
			properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
		});
	});

	it('tests the key against the account endpoint', () => {
		expect(credential.test.request).toMatchObject({
			baseURL: 'https://api.reelsdk.com',
			url: '/v1/me',
		});
		expect(credential.test.rules).toContainEqual({
			type: 'responseCode',
			properties: expect.objectContaining({ value: 401 }),
		});
	});

	it('hides the key and links to the dashboard', () => {
		const apiKey = credential.properties.find((property) => property.name === 'apiKey');
		expect(apiKey?.typeOptions?.password).toBe(true);
		expect(credential.properties[0].displayName).toContain(
			'https://reelsdk.com/dashboard/keys?utm_source=n8n&utm_medium=integration',
		);
	});
});
