import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { ReelSdk } from '../nodes/ReelSdk/ReelSdk.node';
import { FakeApi, binaryFile, executeContext, job, ok } from './helpers';

const execute = async (context: IExecuteFunctions) =>
	(await new ReelSdk().execute.call(context))[0];

const uploaded = (name: string) => ({
	statusCode: 201,
	body: {
		url: `https://api.reelsdk.com/f/in/rand/${name}`,
		bytes: 3,
		content_type: 'application/octet-stream',
		expires_at: '2026-12-10T12:00:00.000Z',
	},
});

const slideshowJob = job({
	op: 'slideshow',
	result: null,
	outputs: {
		video: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4',
		srt: 'https://api.reelsdk.com/f/out/job_abc123/captions.srt',
		vtt: 'https://api.reelsdk.com/f/out/job_abc123/captions.vtt',
		ass: 'https://api.reelsdk.com/f/out/job_abc123/captions.ass',
		transcript: 'https://api.reelsdk.com/f/out/job_abc123/transcript.json',
	},
});

describe('Slideshow > Create', () => {
	const params = (overrides: IDataObject = {}): IDataObject => ({
		resource: 'slideshow',
		operation: 'create',
		imageSource: 'urls',
		imageUrls: 'https://example.com/1.jpg\nhttps://example.com/2.jpg',
		combineItems: false,
		waitForCompletion: true,
		output: 'simplified',
		additionalFields: {},
		options: {},
		...overrides,
	});

	it('turns image links and settings into a slideshow', async () => {
		const api = new FakeApi().on('POST', '/v1/slideshow', ok({ job: slideshowJob }));

		const [item] = await execute(
			executeContext({
				api,
				params: params({
					additionalFields: {
						customSize: '720 x 1280',
						fps: 30,
						transition: 'circleopen',
						transitionSeconds: 0.8,
						motion: 'none',
						fit: 'contain',
						voiceoverText: 'Three hearts, blue blood.',
						voice: 'orion',
						voiceoverVolume: 1.2,
						music: 'https://example.com/track.mp3',
						musicVolume: 0.3,
						captions: 'bold',
						quality: 'high',
					},
				}),
			}),
		);

		expect(api.calls('POST', '/v1/slideshow')[0].body).toEqual({
			images: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
			size: '720x1280',
			fps: 30,
			transition: { type: 'circleopen', seconds: 0.8 },
			fit: 'contain',
			motion: 'none',
			voiceover: { text: 'Three hearts, blue blood.', voice: 'orion', volume: 1.2 },
			music: { url: 'https://example.com/track.mp3', volume: 0.3 },
			captions: 'bold',
			quality: 'high',
		});
		expect(item.json).toEqual({
			id: 'job_abc123',
			status: 'succeeded',
			video_url: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4',
			srt_url: 'https://api.reelsdk.com/f/out/job_abc123/captions.srt',
			duration_s: 31.2,
			cost_usd: 0.3,
			error: null,
		});
	});

	it('takes a list of images with their own durations', async () => {
		const api = new FakeApi().on('POST', '/v1/slideshow', ok({ job: slideshowJob }));
		await execute(
			executeContext({
				api,
				params: params({
					imageUrls: [
						{ url: 'https://example.com/1.jpg', seconds: 2 },
						'https://example.com/2.jpg',
					],
					additionalFields: { size: '1:1', transition: 'wipeleft' },
				}),
			}),
		);

		expect(api.calls('POST', '/v1/slideshow')[0].body).toEqual({
			images: [{ url: 'https://example.com/1.jpg', seconds: 2 }, 'https://example.com/2.jpg'],
			size: '1:1',
			transition: 'wipeleft',
		});
	});

	it('uploads the images attached to the item', async () => {
		const api = new FakeApi()
			.on('POST', '/v1/uploads', (request) => uploaded(String(request.qs.filename)))
			.on('POST', '/v1/slideshow', ok({ job: slideshowJob }));

		await execute(
			executeContext({
				api,
				params: params({ imageSource: 'binary', binaryFields: '' }),
				items: [
					{
						json: {},
						binary: {
							photo: binaryFile('png', 'photo.png', 'image/png'),
							scan: binaryFile('jpg', 'IMG_0001', 'image/jpeg'),
							notes: binaryFile('pdf', 'notes.pdf', 'application/pdf'),
						},
					},
				],
			}),
		);

		const uploads = api.calls('POST', '/v1/uploads');
		expect(uploads.map((request) => request.qs.filename)).toEqual(['photo.png', 'IMG_0001.jpg']);
		expect(uploads[0].headers['Content-Type']).toBe('image/png');
		expect(uploads[0].headers['Idempotency-Key']).toMatch(/^n8n-upload-[0-9a-f]{40}$/);
		expect(Buffer.isBuffer(uploads[0].body)).toBe(true);
		expect(uploads[0].options.json).toBe(false);
		expect(api.calls('POST', '/v1/slideshow')[0].body).toEqual({
			images: [
				'https://api.reelsdk.com/f/in/rand/photo.png',
				'https://api.reelsdk.com/f/in/rand/IMG_0001.jpg',
			],
		});
	});

	it('makes one slideshow from all items when combining', async () => {
		const api = new FakeApi().on('POST', '/v1/slideshow', ok({ job: slideshowJob }));

		const output = await execute(
			executeContext({
				api,
				params: params({ combineItems: true }),
				items: [{ json: {} }, { json: {} }, { json: {} }],
				itemParams: [
					{ imageUrls: 'https://example.com/a.jpg' },
					{ imageUrls: 'https://example.com/b.jpg' },
					{ imageUrls: 'https://example.com/c.jpg' },
				],
			}),
		);

		expect(api.calls('POST', '/v1/slideshow')).toHaveLength(1);
		expect(api.calls('POST', '/v1/slideshow')[0].body).toEqual({
			images: [
				'https://example.com/a.jpg',
				'https://example.com/b.jpg',
				'https://example.com/c.jpg',
			],
		});
		expect(output).toHaveLength(1);
		expect(output[0].pairedItem).toEqual([{ item: 0 }, { item: 1 }, { item: 2 }]);
	});

	it('uses voiceover audio from a binary field', async () => {
		const api = new FakeApi()
			.on('POST', '/v1/uploads', uploaded('voice.mp3'))
			.on('POST', '/v1/slideshow', ok({ job: slideshowJob }));

		await execute(
			executeContext({
				api,
				params: params({ additionalFields: { voiceoverAudio: 'voice' } }),
				items: [{ json: {}, binary: { voice: binaryFile('mp3', 'voice.mp3', 'audio/mpeg') } }],
			}),
		);

		expect(api.calls('POST', '/v1/slideshow')[0].body).toMatchObject({
			voiceover: { url: 'https://api.reelsdk.com/f/in/rand/voice.mp3' },
		});
	});

	it('refuses both voiceover text and audio', async () => {
		const api = new FakeApi();
		const error = await execute(
			executeContext({
				api,
				params: params({
					additionalFields: { voiceoverText: 'Hi', voiceoverAudio: 'https://example.com/v.mp3' },
				}),
			}),
		).catch((e) => e);

		expect(error.message).toBe("Use 'Voiceover Text' or 'Voiceover Audio', not both");
		expect(api.requests).toHaveLength(0);
	});

	it('explains a missing binary field', async () => {
		const error = await execute(
			executeContext({
				api: new FakeApi(),
				params: params({ additionalFields: { music: 'song' } }),
				items: [{ json: {}, binary: { data: binaryFile('mp3', 'a.mp3', 'audio/mpeg') } }],
			}),
		).catch((e) => e);

		expect(error.message).toBe("'Music' needs a file link or the name of a binary field");
		expect(error.description).toContain('Binary fields here: data');
	});
});

describe('Caption > Add', () => {
	const params = (overrides: IDataObject = {}): IDataObject => ({
		resource: 'captions',
		operation: 'add',
		videoSource: 'url',
		videoUrl: 'https://example.com/talk.mp4',
		waitForCompletion: true,
		output: 'simplified',
		additionalFields: {},
		options: {},
		...overrides,
	});

	const captionsJob = job({ op: 'captions', result: null, outputs: slideshowJob.outputs });

	it('captions a video link with a custom style', async () => {
		const api = new FakeApi().on('POST', '/v1/captions', ok({ job: captionsJob }));

		const [item] = await execute(
			executeContext({
				api,
				params: params({
					additionalFields: {
						style: 'minimal',
						captionFont: 'Anton',
						captionPosition: 'top',
						captionUppercase: false,
						captionSize: 1.4,
						language: 'en',
						prompt: 'ReelSDK, n8n',
						words: '[{"word":"Hi","start":0.1,"end":0.4}]',
						quality: 'draft',
						webhookUrl: 'https://example.com/hook',
					},
				}),
			}),
		);

		expect(api.calls('POST', '/v1/captions')[0].body).toEqual({
			video_url: 'https://example.com/talk.mp4',
			style: { preset: 'minimal', font: 'Anton', position: 'top', uppercase: false, size: 1.4 },
			language: 'en',
			prompt: 'ReelSDK, n8n',
			words: [{ word: 'Hi', start: 0.1, end: 0.4 }],
			quality: 'draft',
			webhook_url: 'https://example.com/hook',
		});
		expect(item.json).toMatchObject({
			video_url: 'https://api.reelsdk.com/f/out/job_abc123/video.mp4',
			srt_url: expect.any(String),
			vtt_url: expect.any(String),
			transcript_url: expect.any(String),
		});
	});

	it('uploads a binary video first', async () => {
		const api = new FakeApi()
			.on('POST', '/v1/uploads', uploaded('talk.mov'))
			.on('POST', '/v1/captions', ok({ job: captionsJob }));

		await execute(
			executeContext({
				api,
				params: params({ videoSource: 'binary', binaryField: 'data' }),
				items: [{ json: {}, binary: { data: binaryFile('mov', 'talk.mov', 'video/quicktime') } }],
			}),
		);

		expect(api.calls('POST', '/v1/uploads')[0].qs).toEqual({ filename: 'talk.mov' });
		expect(api.calls('POST', '/v1/captions')[0].body).toEqual({
			video_url: 'https://api.reelsdk.com/f/in/rand/talk.mov',
		});
	});

	it('rejects word timings that are not a list', async () => {
		const error = await execute(
			executeContext({
				api: new FakeApi(),
				params: params({ additionalFields: { words: '{"word":"Hi"}' } }),
			}),
		).catch((e) => e);

		expect(error.message).toBe("'Word Timings' needs a list of words with times");
	});

	it('refuses a file type ReelSDK cannot use', async () => {
		const error = await execute(
			executeContext({
				api: new FakeApi(),
				params: params({ videoSource: 'binary', binaryField: 'data' }),
				items: [{ json: {}, binary: { data: binaryFile('x', 'notes.pdf', 'application/pdf') } }],
			}),
		).catch((e) => e);

		expect(error.message).toBe("ReelSDK can't use the file in 'data' (notes.pdf)");
	});
});

describe('FFmpeg > Run', () => {
	const params = (overrides: IDataObject = {}): IDataObject => ({
		resource: 'ffmpeg',
		operation: 'run',
		args: 'ffmpeg -i in.mp4 -t 1 out.mp4',
		inputFiles: { files: [{ name: 'in.mp4', source: 'url', url: 'https://example.com/in.mp4' }] },
		waitForCompletion: true,
		output: 'simplified',
		additionalFields: {},
		options: {},
		...overrides,
	});

	const ffmpegJob = job({
		op: 'ffmpeg',
		result: null,
		outputs: {
			'thumb.jpg': 'https://api.reelsdk.com/f/out/job_abc123/thumb.jpg',
			'out.mp4': 'https://api.reelsdk.com/f/out/job_abc123/out.mp4',
		},
	});

	it('runs a pasted command on links and uploaded files', async () => {
		const api = new FakeApi()
			.on('POST', '/v1/uploads', uploaded('logo.png'))
			.on('POST', '/v1/ffmpeg', ok({ job: ffmpegJob }));

		const [item] = await execute(
			executeContext({
				api,
				params: params({
					inputFiles: {
						files: [
							{ name: 'in.mp4', source: 'url', url: 'https://example.com/in.mp4' },
							{ name: 'logo.png', source: 'binary', binaryField: 'logo' },
						],
					},
					additionalFields: { outputs: 'out.mp4, thumb.jpg', timeoutS: 120 },
				}),
				items: [{ json: {}, binary: { logo: binaryFile('png', 'brand.png', 'image/png') } }],
			}),
		);

		expect(api.calls('POST', '/v1/uploads')[0].qs).toEqual({ filename: 'logo.png' });
		expect(api.calls('POST', '/v1/ffmpeg')[0].body).toEqual({
			args: '-i in.mp4 -t 1 out.mp4',
			inputs: {
				'in.mp4': 'https://example.com/in.mp4',
				'logo.png': 'https://api.reelsdk.com/f/in/rand/logo.png',
			},
			outputs: ['out.mp4', 'thumb.jpg'],
			timeout_s: 120,
		});
		expect(item.json).toEqual({
			id: 'job_abc123',
			status: 'succeeded',
			video_url: 'https://api.reelsdk.com/f/out/job_abc123/out.mp4',
			output_url: 'https://api.reelsdk.com/f/out/job_abc123/thumb.jpg',
			file_urls: ffmpegJob.outputs,
			duration_s: 31.2,
			cost_usd: 0.3,
			error: null,
		});
	});

	it('accepts arguments as a list', async () => {
		const api = new FakeApi().on('POST', '/v1/ffmpeg', ok({ job: ffmpegJob }));
		await execute(
			executeContext({
				api,
				params: params({ args: ['ffmpeg', '-i', 'in.mp4', 'out.mp4'] }),
			}),
		);

		expect(api.calls('POST', '/v1/ffmpeg')[0].body).toMatchObject({
			args: ['-i', 'in.mp4', 'out.mp4'],
		});
	});

	it('refuses two inputs with the same name before uploading', async () => {
		const api = new FakeApi();
		const error = await execute(
			executeContext({
				api,
				params: params({
					inputFiles: {
						files: [
							{ name: 'in.mp4', source: 'url', url: 'https://example.com/a.mp4' },
							{ name: 'in.mp4', source: 'binary', binaryField: 'data' },
						],
					},
				}),
			}),
		).catch((e) => e);

		expect(error.message).toBe("Two input files are called 'in.mp4'");
		expect(api.requests).toHaveLength(0);
	});

	it('downloads every output file when asked', async () => {
		const api = new FakeApi().on('POST', '/v1/ffmpeg', ok({ job: ffmpegJob }));
		const downloads = new FakeApi().on('GET', /\/f\/out\//, (request) =>
			ok(Buffer.from(request.path), { 'content-type': 'application/octet-stream' }),
		);

		const [item] = await execute(
			executeContext({ api, downloads, params: params({ options: { downloadOutputs: true } }) }),
		);

		expect(Object.keys(item.binary ?? {})).toEqual(['data', 'out']);
		expect(item.binary?.data.fileName).toBe('thumb.jpg');
		expect(item.binary?.out.fileName).toBe('out.mp4');
	});
});
