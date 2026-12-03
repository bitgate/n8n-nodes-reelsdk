import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { mapConcurrently } from '../transport/pool';
import type { RunContext } from './common';
import {
	assignDefined,
	collection,
	downloadAllOutputsOption,
	maxWaitOption,
	outputProperties,
	requireText,
	showFor,
	splitList,
	uniqueIdOption,
	waitForCompletionProperty,
	webhookUrlField,
} from './common';
import { createJobItem } from './jobItem';
import { uploadedUrl } from './media';

const UPLOAD_CONCURRENCY = 4;

const runProperties: INodeProperties[] = [
	{
		displayName: 'Arguments',
		name: 'args',
		type: 'string',
		required: true,
		default: '',
		typeOptions: { rows: 3 },
		placeholder: 'e.g. -i input.mp4 -vf scale=720:-2 output.mp4',
		description:
			"Everything after 'ffmpeg'. Refer to input files by their names and end with the output file name.",
	},
	{
		displayName: 'Input Files',
		name: 'inputFiles',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		placeholder: 'Add Input File',
		default: {},
		description: 'Files FFmpeg can read, by the names used in the arguments',
		options: [
			{
				displayName: 'File',
				name: 'files',
				values: [
					{
						displayName: 'File Name',
						name: 'name',
						type: 'string',
						required: true,
						default: '',
						placeholder: 'e.g. input.mp4',
						description:
							'The name to use in the arguments: letters, numbers, dots, dashes and underscores',
					},
					{
						displayName: 'From',
						name: 'source',
						type: 'options',
						default: 'url',
						options: [
							{ name: 'URL', value: 'url' },
							{ name: 'Binary File', value: 'binary' },
						],
					},
					{
						displayName: 'URL',
						name: 'url',
						type: 'string',
						default: '',
						placeholder: 'e.g. https://example.com/clip.mp4',
						displayOptions: { show: { source: ['url'] } },
					},
					{
						displayName: 'Input Binary Field',
						name: 'binaryField',
						type: 'string',
						default: 'data',
						hint: 'The name of the input binary field with the file',
						displayOptions: { show: { source: ['binary'] } },
					},
				],
			},
		],
	},
	waitForCompletionProperty(
		'Whether to wait for the output files. Turn off to get the queued job right away and pick it up later.',
	),
	...outputProperties,
	collection('Additional Fields', [
		{
			displayName: 'Output Files',
			name: 'outputs',
			type: 'string',
			default: '',
			placeholder: 'e.g. output.mp4, thumbnail.jpg',
			description: 'The files to keep, comma-separated. Defaults to the last argument.',
		},
		{
			displayName: 'Timeout (Seconds)',
			name: 'timeoutS',
			type: 'number',
			default: 600,
			typeOptions: { minValue: 1, maxValue: 600 },
			description: 'Stop FFmpeg after this many seconds',
		},
		webhookUrlField,
	]),
	collection('Options', [
		downloadAllOutputsOption(
			"Whether to put the output files on the item as binary data. The first file goes in the 'data' field.",
		),
		maxWaitOption,
		uniqueIdOption,
	]),
];

export const ffmpegProperties = showFor('ffmpeg', 'run', runProperties);

export async function runFfmpeg(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	return await createJobItem(this, itemIndex, run, 'ffmpeg', async () =>
		ffmpegBody(this, itemIndex, run.abortSignal),
	);
}

export async function ffmpegBody(
	context: IExecuteFunctions,
	itemIndex: number,
	abortSignal: AbortSignal,
): Promise<IDataObject> {
	const fields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
	const files = context.getNodeParameter('inputFiles.files', itemIndex, []) as IDataObject[];
	const args = ffmpegArgs(context, itemIndex);

	const names = new Set<string>();
	for (const file of files) {
		const name = requireText(context, itemIndex, file.name, 'Every input file needs a file name');
		if (names.has(name)) {
			throw new NodeOperationError(context.getNode(), `Two input files are called '${name}'`, {
				itemIndex,
			});
		}
		names.add(name);
	}

	const entries = await mapConcurrently(files, UPLOAD_CONCURRENCY, async (file) => {
		const name = String(file.name).trim();
		const url =
			file.source === 'binary'
				? await uploadedUrl(
						context,
						itemIndex,
						String(file.binaryField || 'data'),
						abortSignal,
						name,
					)
				: requireText(context, itemIndex, file.url, `Add a URL for the input file '${name}'`);
		return [name, url] as const;
	});

	const outputs = splitList(fields.outputs);
	return assignDefined(
		{ args },
		{
			inputs: entries.length > 0 ? Object.fromEntries(entries) : undefined,
			outputs: outputs.length > 0 ? outputs : undefined,
			timeout_s: fields.timeoutS,
			webhook_url: fields.webhookUrl,
		},
	);
}

function ffmpegArgs(context: IExecuteFunctions, itemIndex: number): string | string[] {
	const value = context.getNodeParameter('args', itemIndex, '') as unknown;

	// People often paste the whole command, so we drop a leading 'ffmpeg'
	if (Array.isArray(value)) {
		const args = value.map(String);
		return args[0]?.trim().toLowerCase() === 'ffmpeg' ? args.slice(1) : args;
	}
	const args = String(value ?? '')
		.trim()
		.replace(/^ffmpeg\s+/i, '');
	if (args === '') {
		throw new NodeOperationError(context.getNode(), 'Add the FFmpeg arguments', { itemIndex });
	}
	return args;
}
