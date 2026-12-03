import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { CAPTION_PRESET_OPTIONS, QUALITY_OPTIONS } from './choices';
import type { RunContext } from './common';
import {
	assignDefined,
	captionStyle,
	captionStyleFields,
	captionsValue,
	collection,
	downloadOutputsOption,
	languageCodeField,
	maxWaitOption,
	outputProperties,
	requireText,
	showFor,
	uniqueIdOption,
	waitForCompletionProperty,
	webhookUrlField,
} from './common';
import { createJobItem } from './jobItem';
import { uploadedUrl } from './media';

const addProperties: INodeProperties[] = [
	{
		displayName: 'Video From',
		name: 'videoSource',
		type: 'options',
		noDataExpression: true,
		default: 'url',
		options: [
			{ name: 'URL', value: 'url' },
			{
				name: 'Binary File',
				value: 'binary',
				description: 'A video an earlier node attached to the item',
			},
		],
	},
	{
		displayName: 'Video URL',
		name: 'videoUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://example.com/clip.mp4',
		description: 'Link to the video to caption, up to 15 minutes long',
		displayOptions: { show: { videoSource: ['url'] } },
	},
	{
		displayName: 'Input Binary Field',
		name: 'binaryField',
		type: 'string',
		required: true,
		default: 'data',
		hint: 'The name of the input binary field with the video',
		displayOptions: { show: { videoSource: ['binary'] } },
	},
	waitForCompletionProperty(
		'Whether to wait for the captioned video. Turn off to get the queued job right away and pick it up later.',
	),
	...outputProperties,
	collection('Additional Fields', [
		{
			displayName: 'Caption Style',
			name: 'style',
			type: 'options',
			default: 'bold',
			options: CAPTION_PRESET_OPTIONS,
			description: 'Caption look. The caption fields below fine-tune it.',
		},
		...captionStyleFields,
		languageCodeField('Spoken language, like en or es. Leave empty to detect it.'),
		{
			displayName: 'Spelling Hints',
			name: 'prompt',
			type: 'string',
			default: '',
			placeholder: 'e.g. ReelSDK, Zapier, Kubernetes',
			description: 'Names and terms to spell right, up to 500 characters',
		},
		{
			displayName: 'Quality',
			name: 'quality',
			type: 'options',
			default: 'standard',
			options: QUALITY_OPTIONS,
		},
		{
			displayName: 'Word Timings',
			name: 'words',
			type: 'json',
			default: '',
			placeholder: 'e.g. [{"word": "Hello", "start": 0.1, "end": 0.4}]',
			description: 'Your own transcript with times in seconds. Skips transcription.',
		},
		webhookUrlField,
	]),
	collection('Options', [
		downloadOutputsOption(['video', 'srt', 'vtt', 'ass', 'transcript']),
		maxWaitOption,
		uniqueIdOption,
	]),
];

export const captionsProperties = showFor('captions', 'add', addProperties);

export async function addCaptions(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	return await createJobItem(this, itemIndex, run, 'captions', async () =>
		captionsBody(this, itemIndex, run.abortSignal),
	);
}

export async function captionsBody(
	context: IExecuteFunctions,
	itemIndex: number,
	abortSignal: AbortSignal,
): Promise<IDataObject> {
	const fields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
	const videoUrl =
		context.getNodeParameter('videoSource', itemIndex) === 'binary'
			? await uploadedUrl(
					context,
					itemIndex,
					context.getNodeParameter('binaryField', itemIndex, 'data') as string,
					abortSignal,
				)
			: requireText(
					context,
					itemIndex,
					context.getNodeParameter('videoUrl', itemIndex, ''),
					'Add the URL of the video to caption',
				);

	return assignDefined(
		{ video_url: videoUrl },
		{
			style: captionsValue(fields.style, captionStyle(fields)),
			language: fields.language,
			prompt: fields.prompt,
			words: wordTimings(context, itemIndex, fields.words),
			quality: fields.quality,
			webhook_url: fields.webhookUrl,
		},
	);
}

function wordTimings(
	context: IExecuteFunctions,
	itemIndex: number,
	value: unknown,
): unknown[] | undefined {
	if (value === undefined || value === null || value === '') return undefined;

	let words: unknown = value;
	if (typeof value === 'string') {
		try {
			words = JSON.parse(value);
		} catch {
			words = undefined;
		}
	}
	if (!Array.isArray(words)) {
		throw new NodeOperationError(
			context.getNode(),
			"'Word Timings' needs a list of words with times",
			{
				itemIndex,
				description:
					'Use JSON like [{"word": "Hello", "start": 0.1, "end": 0.4}], times in seconds.',
			},
		);
	}
	return words;
}
