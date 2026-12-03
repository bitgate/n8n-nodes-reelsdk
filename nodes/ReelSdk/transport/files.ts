import type {
	IBinaryData,
	IBinaryKeyData,
	IExecuteFunctions,
	IN8nHttpFullResponse,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { CLIENT_HEADERS } from './constants';
import { ReelSdkApiError, toNodeError } from './errors';
import { uploadKey } from './idempotency';
import { apiRequest, backoffMs, isNetworkError, pause, throwIfCancelled } from './request';
import type { MultipartUpload, ReelSdkJob, Upload } from './types';

type BinaryContent = Parameters<IExecuteFunctions['helpers']['prepareBinaryData']>[0];

export const MAX_SIMPLE_UPLOAD_BYTES = 100 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 8 * 1024 * 1024;
const TRANSFER_TIMEOUT_MS = 600_000;
const MAX_DOWNLOAD_ATTEMPTS = 3;

const SUPPORTED_EXTENSIONS = new Set(
	'mp4 m4v mov webm mkv avi ts gif png jpg jpeg webp avif bmp mp3 m4a aac wav ogg opus flac json srt vtt ass txt'.split(
		' ',
	),
);

const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
	'video/mp4': 'mp4',
	'video/x-m4v': 'm4v',
	'video/quicktime': 'mov',
	'video/webm': 'webm',
	'video/x-matroska': 'mkv',
	'video/x-msvideo': 'avi',
	'video/mp2t': 'ts',
	'image/gif': 'gif',
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/jpg': 'jpg',
	'image/webp': 'webp',
	'image/avif': 'avif',
	'image/bmp': 'bmp',
	'audio/mpeg': 'mp3',
	'audio/mp3': 'mp3',
	'audio/mp4': 'm4a',
	'audio/x-m4a': 'm4a',
	'audio/aac': 'aac',
	'audio/wav': 'wav',
	'audio/x-wav': 'wav',
	'audio/wave': 'wav',
	'audio/ogg': 'ogg',
	'audio/opus': 'opus',
	'audio/flac': 'flac',
	'audio/x-flac': 'flac',
	'application/json': 'json',
	'application/x-subrip': 'srt',
	'text/srt': 'srt',
	'text/vtt': 'vtt',
	'text/x-ssa': 'ass',
	'text/plain': 'txt',
};

export interface TransferOptions {
	fileName?: string;
	abortSignal?: AbortSignal;
}

export async function uploadBinary(
	context: IExecuteFunctions,
	itemIndex: number,
	binaryField: string,
	options: TransferOptions = {},
): Promise<Upload> {
	const binary = context.helpers.assertBinaryData(itemIndex, binaryField);
	const fileName = uploadFileName(context, itemIndex, binary, binaryField, options.fileName);
	const size = await binarySize(context, binary);

	if (size > MAX_SIMPLE_UPLOAD_BYTES && binary.id) {
		const stream = await context.helpers.getBinaryStream(binary.id, STREAM_CHUNK_BYTES);
		return await uploadInParts(context, stream, fileName, size, options.abortSignal);
	}

	const content = await context.helpers.getBinaryDataBuffer(itemIndex, binaryField);
	if (content.length > MAX_SIMPLE_UPLOAD_BYTES) {
		return await uploadInParts(context, [content], fileName, content.length, options.abortSignal);
	}

	const response = await apiRequest<Upload>(context, {
		method: 'POST',
		path: '/v1/uploads',
		qs: { filename: fileName },
		body: content,
		headers: {
			'Content-Type': binary.mimeType || 'application/octet-stream',
			'Idempotency-Key': uploadKey(fileName, content),
		},
		timeoutMs: TRANSFER_TIMEOUT_MS,
		resendable: true,
		abortSignal: options.abortSignal,
	});
	return response.body;
}

async function uploadInParts(
	context: IExecuteFunctions,
	source: AsyncIterable<unknown> | Iterable<Buffer>,
	fileName: string,
	size: number,
	abortSignal?: AbortSignal,
): Promise<Upload> {
	const { body: upload } = await apiRequest<MultipartUpload>(context, {
		method: 'POST',
		path: '/v1/uploads/multipart',
		qs: { filename: fileName, bytes: size },
		abortSignal,
	});
	const uploadPath = `/v1/uploads/multipart/${encodeURIComponent(upload.upload_id)}`;

	let completed = false;
	try {
		const parts: Array<{ part: number; etag: string }> = [];
		for await (const content of exactParts(source, upload.part_size)) {
			const part = parts.length + 1;
			const { body } = await apiRequest<{ part: number; etag: string }>(context, {
				method: 'PUT',
				path: `${uploadPath}/${part}`,
				body: content,
				headers: { 'Content-Type': 'application/octet-stream' },
				timeoutMs: TRANSFER_TIMEOUT_MS,
				resendable: true,
				abortSignal,
			});
			parts.push({ part, etag: body.etag });
		}

		const { body } = await apiRequest<Upload>(context, {
			method: 'POST',
			path: `${uploadPath}/complete`,
			body: { parts },
			timeoutMs: TRANSFER_TIMEOUT_MS,
			abortSignal,
		});
		completed = true;
		return body;
	} finally {
		// A half-done upload only holds storage, so cleaning it up is best effort
		if (!completed) {
			await apiRequest(context, { method: 'DELETE', path: uploadPath, retryBudgetMs: 0 }).catch(
				() => undefined,
			);
		}
	}
}

export async function* exactParts(
	source: AsyncIterable<unknown> | Iterable<Buffer>,
	partSize: number,
): AsyncGenerator<Buffer> {
	let pending: Buffer[] = [];
	let pendingBytes = 0;
	for await (const chunk of source) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
		pending.push(buffer);
		pendingBytes += buffer.length;
		while (pendingBytes >= partSize) {
			const joined = Buffer.concat(pending, pendingBytes);
			yield joined.subarray(0, partSize);
			const rest = joined.subarray(partSize);
			pending = rest.length > 0 ? [rest] : [];
			pendingBytes = rest.length;
		}
	}
	if (pendingBytes > 0) yield Buffer.concat(pending, pendingBytes);
}

export async function downloadFile(
	context: IExecuteFunctions,
	url: string,
	options: TransferOptions = {},
): Promise<IBinaryData> {
	for (let attempt = 1; ; attempt++) {
		throwIfCancelled(options.abortSignal);
		try {
			const response = (await context.helpers.httpRequest({
				method: 'GET',
				url,
				headers: CLIENT_HEADERS,
				encoding: 'stream',
				returnFullResponse: true,
				ignoreHttpStatusErrors: true,
				timeout: TRANSFER_TIMEOUT_MS,
				abortSignal: options.abortSignal,
			})) as IN8nHttpFullResponse;
			const body = response.body as BinaryContent;
			if (response.statusCode >= 400) throw await downloadError(context, response.statusCode, body);

			const mimeType = String(response.headers?.['content-type'] ?? '')
				.split(';')[0]
				.trim();
			return await context.helpers.prepareBinaryData(
				body,
				options.fileName || fileNameFromUrl(url),
				mimeType || undefined,
			);
		} catch (error) {
			throwIfCancelled(options.abortSignal);
			const transient =
				isNetworkError(error) || (error instanceof ReelSdkApiError && error.statusCode >= 500);
			if (!transient || attempt >= MAX_DOWNLOAD_ATTEMPTS) {
				throw toNodeError(context.getNode(), error);
			}
			await pause(backoffMs(attempt), options.abortSignal);
		}
	}
}

export async function downloadJobOutputs(
	context: IExecuteFunctions,
	job: ReelSdkJob,
	wanted: string[] | 'all',
	abortSignal?: AbortSignal,
): Promise<IBinaryKeyData> {
	const outputs = job.outputs ?? {};
	const names = wanted === 'all' ? Object.keys(outputs) : wanted.filter((name) => outputs[name]);
	const binary: IBinaryKeyData = {};

	for (const [index, name] of names.entries()) {
		const url = outputs[name];
		const isFileName = name.includes('.');
		const field = binaryFieldName(name, index, isFileName, binary);
		const fileName = isFileName ? name : `${job.id}.${extensionOf(fileNameFromUrl(url)) || name}`;
		binary[field] = await downloadFile(context, url, { fileName, abortSignal });
	}
	return binary;
}

function binaryFieldName(
	name: string,
	index: number,
	isFileName: boolean,
	taken: IBinaryKeyData,
): string {
	if (name === 'video' || (isFileName && index === 0)) return 'data';

	const base =
		(isFileName ? name.replace(/\.[^.]*$/, '') : name).replace(/[^A-Za-z0-9_]/g, '_') || 'file';
	let field = base;
	for (let suffix = 2; field in taken || field === 'data'; suffix++) field = `${base}_${suffix}`;
	return field;
}

async function downloadError(
	context: IExecuteFunctions,
	statusCode: number,
	body: BinaryContent,
): Promise<ReelSdkApiError> {
	let text = '';
	try {
		text = (await context.helpers.binaryToBuffer(body)).toString('utf8');
	} catch {
		text = '';
	}

	try {
		const parsed = JSON.parse(text) as { error?: { code?: string; message?: string } };
		if (parsed?.error?.message) return new ReelSdkApiError(statusCode, parsed);
	} catch {
		// Not JSON, so we describe the status ourselves
	}
	const message =
		statusCode === 404 || statusCode === 403 || statusCode === 410
			? "This file link doesn't work anymore. Get the job again for fresh links."
			: `Couldn't download the file (HTTP ${statusCode})`;
	return new ReelSdkApiError(statusCode, { error: { code: `HTTP_${statusCode}`, message } });
}

function uploadFileName(
	context: IExecuteFunctions,
	itemIndex: number,
	binary: IBinaryData,
	binaryField: string,
	preferred?: string,
): string {
	const name = (preferred || binary.fileName || '').trim();
	const extension = extensionOf(name) || (binary.fileExtension ?? '').toLowerCase();
	if (SUPPORTED_EXTENSIONS.has(extension)) {
		return extensionOf(name) ? name : `${name || binaryField}.${extension}`;
	}

	const fromMimeType =
		EXTENSION_BY_MIME_TYPE[(binary.mimeType ?? '').split(';')[0].trim().toLowerCase()];
	if (fromMimeType) return `${name.replace(/\.[^.]*$/, '') || binaryField}.${fromMimeType}`;

	throw new NodeOperationError(
		context.getNode(),
		`ReelSDK can't use the file in '${binaryField}' (${name || binary.mimeType || 'unknown type'})`,
		{
			itemIndex,
			description:
				'Use a video, image, audio or caption file, like mp4, mov, webm, jpg, png, webp, mp3, wav or srt.',
		},
	);
}

async function binarySize(context: IExecuteFunctions, binary: IBinaryData): Promise<number> {
	if (typeof binary.bytes === 'number') return binary.bytes;
	if (binary.id) return (await context.helpers.getBinaryMetadata(binary.id)).fileSize;
	return Buffer.byteLength(binary.data, 'base64');
}

function extensionOf(name: string): string {
	const match = /\.([A-Za-z0-9]+)$/.exec(name);
	return match ? match[1].toLowerCase() : '';
}

function fileNameFromUrl(url: string): string {
	try {
		const last = new URL(url).pathname.split('/').filter(Boolean).pop();
		return last ? decodeURIComponent(last) : 'file';
	} catch {
		return 'file';
	}
}
