import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { uploadBinary } from '../transport/files';
import { mapConcurrently } from '../transport/pool';

const UPLOAD_CONCURRENCY = 4;
const HTTP_URL = /^https?:\/\//i;
const IMAGE_EXTENSIONS = /^(png|jpe?g|webp|avif|bmp|gif)$/i;

export async function uploadedUrl(
	context: IExecuteFunctions,
	itemIndex: number,
	binaryField: string,
	abortSignal: AbortSignal,
	fileName?: string,
): Promise<string> {
	return (await uploadBinary(context, itemIndex, binaryField, { abortSignal, fileName })).url;
}

export async function uploadAll(
	context: IExecuteFunctions,
	files: Array<{ itemIndex: number; binaryField: string }>,
	abortSignal: AbortSignal,
): Promise<string[]> {
	return await mapConcurrently(files, UPLOAD_CONCURRENCY, async ({ itemIndex, binaryField }) =>
		uploadedUrl(context, itemIndex, binaryField, abortSignal),
	);
}

export async function fileInputUrl(
	context: IExecuteFunctions,
	itemIndex: number,
	value: string,
	label: string,
	abortSignal: AbortSignal,
): Promise<string> {
	const input = value.trim();
	if (HTTP_URL.test(input)) return input;

	const binary = context.getInputData()[itemIndex]?.binary ?? {};
	if (!(input in binary)) {
		const available = Object.keys(binary);
		throw new NodeOperationError(
			context.getNode(),
			`'${label}' needs a file link or the name of a binary field`,
			{
				itemIndex,
				description: available.length
					? `There's no binary field called '${input}' on this item. Binary fields here: ${available.join(', ')}.`
					: `'${input}' isn't a link, and this item has no binary files. Use a link that starts with https://.`,
			},
		);
	}
	return await uploadedUrl(context, itemIndex, input, abortSignal);
}

export function imageBinaryFields(
	context: IExecuteFunctions,
	itemIndex: number,
	requested: string[],
): string[] {
	if (requested.length > 0) return requested;
	const binary = context.getInputData()[itemIndex]?.binary ?? {};
	return Object.keys(binary).filter((field) => {
		const file = binary[field];
		return file.mimeType?.startsWith('image/') || IMAGE_EXTENSIONS.test(file.fileExtension ?? '');
	});
}

export type ImageInput = string | IDataObject;

export function parseUrlList(value: unknown): ImageInput[] {
	if (Array.isArray(value)) {
		return value.flatMap((entry): ImageInput[] => {
			if (typeof entry === 'string') return splitUrls(entry);
			if (entry && typeof entry === 'object' && typeof (entry as IDataObject).url === 'string') {
				const { url, seconds } = entry as IDataObject;
				const hasSeconds = seconds !== undefined && seconds !== null && seconds !== '';
				return [hasSeconds ? { url, seconds: Number(seconds) } : String(url)];
			}
			return [];
		});
	}
	if (typeof value !== 'string') return [];

	const text = value.trim();
	if (text.startsWith('[')) {
		try {
			return parseUrlList(JSON.parse(text));
		} catch {
			// Not JSON after all, so we read it as plain lines
		}
	}
	return splitUrls(text);
}

function splitUrls(text: string): string[] {
	return text
		.split(/\s*(?:\r?\n|,(?=\s*https?:\/\/))\s*/)
		.map((entry) => entry.trim())
		.filter(Boolean);
}
