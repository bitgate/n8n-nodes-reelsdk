import type { IDataObject } from 'n8n-workflow';

import { isFinished } from './jobs';
import type { ReelSdkJob } from './types';

export type OutputMode = 'simplified' | 'raw' | 'selected';

const URL_OUTPUTS: Record<string, string[]> = {
	shorts: ['video', 'poster', 'srt', 'vtt', 'transcript'],
	slideshow: ['video', 'srt', 'vtt', 'ass', 'transcript'],
	captions: ['video', 'srt', 'vtt', 'ass', 'transcript'],
};

const SIMPLIFIED_URL_FIELDS: Record<string, string[]> = {
	shorts: ['video_url', 'poster_url'],
	slideshow: ['video_url', 'srt_url'],
	captions: ['video_url', 'srt_url', 'vtt_url', 'transcript_url'],
	ffmpeg: ['video_url', 'output_url', 'file_urls'],
};

const VIDEO_FILE = /\.(mp4|m4v|mov|webm|mkv|avi|ts|gif)$/i;

export const SELECTABLE_FIELDS = [
	'status',
	'stage',
	'video_url',
	'poster_url',
	'srt_url',
	'vtt_url',
	'ass_url',
	'transcript_url',
	'output_url',
	'file_urls',
	'title',
	'post_caption',
	'scenes',
	'duration_s',
	'cost_usd',
	'usage',
	'error',
	'op',
	'created_at',
	'finished_at',
	'outputs',
	'result',
	'poll_url',
] as const;

export function friendlyFields(job: ReelSdkJob): IDataObject {
	const outputs = job.outputs ?? {};
	if (job.op === 'ffmpeg') {
		const names = Object.keys(outputs);
		const video = names.find((name) => VIDEO_FILE.test(name));
		return {
			video_url: video ? outputs[video] : null,
			output_url: names.length > 0 ? outputs[names[0]] : null,
			file_urls: outputs,
		};
	}

	const fields: IDataObject = {};
	for (const name of URL_OUTPUTS[job.op] ?? Object.keys(outputs)) {
		fields[`${name}_url`] = outputs[name] ?? null;
	}
	if (job.op === 'shorts') {
		fields.title = job.result?.title ?? null;
		fields.post_caption = job.result?.post_caption ?? null;
	}
	return fields;
}

export function rawOutput(job: ReelSdkJob): IDataObject {
	const { id, status, ...rest } = job;
	return { id, status, ...friendlyFields(job), ...rest } as IDataObject;
}

export function simplifiedOutput(job: ReelSdkJob): IDataObject {
	const friendly = friendlyFields(job);
	const urls: IDataObject = {};
	for (const field of SIMPLIFIED_URL_FIELDS[job.op] ?? Object.keys(friendly)) {
		if (field in friendly) urls[field] = friendly[field];
	}

	return {
		id: job.id,
		status: job.status,
		...(isFinished(job) ? {} : { stage: job.stage ?? null }),
		...urls,
		...(job.op === 'shorts' ? { title: friendly.title, post_caption: friendly.post_caption } : {}),
		duration_s: job.duration_s ?? null,
		cost_usd: job.cost_usd ?? null,
		error: job.error ?? null,
	} as IDataObject;
}

export function selectedOutput(job: ReelSdkJob, fields: string[]): IDataObject {
	const available: IDataObject = { ...rawOutput(job), scenes: job.result?.scenes ?? null };
	const selected: IDataObject = { id: job.id };
	for (const field of fields) selected[field] = available[field] ?? null;
	return selected;
}

export function shapeJob(job: ReelSdkJob, mode: OutputMode, fields: string[] = []): IDataObject {
	if (mode === 'raw') return rawOutput(job);
	if (mode === 'selected') return selectedOutput(job, fields);
	return simplifiedOutput(job);
}
