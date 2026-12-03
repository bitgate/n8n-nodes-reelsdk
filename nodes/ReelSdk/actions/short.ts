import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';

import {
	ASPECT_OPTIONS,
	CAPTION_OPTIONS,
	IMAGE_STYLE_OPTIONS,
	MUSIC_OPTIONS,
	SHORT_LANGUAGE_OPTIONS,
	SHORT_VOICE_OPTIONS,
	SPANISH_VOICES,
} from './choices';
import type { RunContext } from './common';
import {
	assignDefined,
	captionStyle,
	captionStyleFields,
	captionsValue,
	collection,
	downloadOutputsOption,
	maxWaitOption,
	outputProperties,
	requireText,
	showFor,
	uniqueIdOption,
	waitForCompletionProperty,
	webhookUrlField,
} from './common';
import { createJobItem } from './jobItem';

const createProperties: INodeProperties[] = [
	{
		displayName: 'Source',
		name: 'source',
		type: 'options',
		noDataExpression: true,
		default: 'topic',
		options: [
			{
				name: 'Topic',
				value: 'topic',
				description: 'ReelSDK writes the script, then makes the video',
			},
			{ name: 'Script', value: 'script', description: 'Your own narration, read word for word' },
		],
	},
	{
		displayName: 'Topic',
		name: 'topic',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. Why octopuses have three hearts',
		description: 'What the video is about, up to 500 characters',
		displayOptions: { show: { source: ['topic'] } },
	},
	{
		displayName: 'Script',
		name: 'script',
		type: 'string',
		required: true,
		default: '',
		typeOptions: { rows: 6 },
		placeholder:
			'e.g. Octopuses have three hearts. Two pump blood to the gills, one to the body...',
		description:
			'The narration, read word for word. Up to 3,000 characters or 3 minutes of speech.',
		displayOptions: { show: { source: ['script'] } },
	},
	{
		displayName: 'Format Name or ID',
		name: 'format',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getFormats' },
		default: '',
		description:
			'A ready-made format that sets the story, look, voice and music. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	waitForCompletionProperty(
		'Whether to wait for the finished video. Turn off to get the queued job right away and pick it up later.',
	),
	...outputProperties,
	collection('Additional Fields', [
		{
			displayName: 'Aspect Ratio',
			name: 'aspect',
			type: 'options',
			default: '9:16',
			options: ASPECT_OPTIONS,
		},
		{
			displayName: 'Captions',
			name: 'captions',
			type: 'options',
			default: 'bold',
			options: CAPTION_OPTIONS,
			description: 'Caption look. The caption fields below fine-tune it.',
		},
		...captionStyleFields,
		{
			displayName: 'Duration (Seconds)',
			name: 'durationS',
			type: 'number',
			default: 45,
			typeOptions: { minValue: 15, maxValue: 90 },
			description: 'Length of a topic video, 15 to 90 seconds. A script sets its own length.',
		},
		{
			displayName: 'Image Style',
			name: 'style',
			type: 'options',
			default: 'cinematic',
			options: IMAGE_STYLE_OPTIONS,
		},
		{
			displayName: 'Language',
			name: 'language',
			type: 'options',
			default: 'en',
			options: SHORT_LANGUAGE_OPTIONS,
			description: 'Language of the script and voiceover',
		},
		{
			displayName: 'Music',
			name: 'music',
			type: 'options',
			default: 'auto',
			options: MUSIC_OPTIONS,
		},
		{
			displayName: 'Visuals Topic',
			name: 'visualTopic',
			type: 'string',
			default: '',
			placeholder: 'e.g. Deep sea creatures',
			description: 'What the images should show while your script plays',
			displayOptions: { show: { '/source': ['script'] } },
		},
		{
			displayName: 'Voice',
			name: 'voice',
			type: 'options',
			default: 'luna',
			options: SHORT_VOICE_OPTIONS,
			description: 'Narrator voice. French, Japanese, Chinese and Korean use their own voice.',
		},
		webhookUrlField,
	]),
	collection('Options', [
		downloadOutputsOption(['video', 'poster', 'srt', 'vtt', 'transcript']),
		maxWaitOption,
		uniqueIdOption,
	]),
];

export const shortProperties = showFor('short', 'create', createProperties);

export async function createShort(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	return await createJobItem(this, itemIndex, run, 'shorts', async () =>
		shortBody(this, itemIndex),
	);
}

export function shortBody(context: IExecuteFunctions, itemIndex: number): IDataObject {
	const source = context.getNodeParameter('source', itemIndex) as string;
	const fields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
	const body: IDataObject = {};

	if (source === 'script') {
		body.script = requireText(
			context,
			itemIndex,
			context.getNodeParameter('script', itemIndex, ''),
			"Add a script, or set 'Source' to 'Topic'",
		);
		assignDefined(body, { topic: fields.visualTopic });
	} else {
		body.topic = requireText(
			context,
			itemIndex,
			context.getNodeParameter('topic', itemIndex, ''),
			"Add a topic, or set 'Source' to 'Script'",
		);
		assignDefined(body, { duration_s: fields.durationS });
	}

	// A Spanish voice only works in Spanish, so it brings its language along
	const voice = typeof fields.voice === 'string' ? fields.voice : undefined;
	const language = fields.language ?? (voice && SPANISH_VOICES.includes(voice) ? 'es' : undefined);

	assignDefined(body, {
		format: context.getNodeParameter('format', itemIndex, '') as string,
		aspect: fields.aspect,
		style: fields.style,
		language,
		voice,
		music: fields.music,
		captions: captionsValue(fields.captions, captionStyle(fields)),
		webhook_url: fields.webhookUrl,
	});
	return body;
}
