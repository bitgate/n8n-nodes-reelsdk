import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	CAPTION_OPTIONS,
	ENGLISH_VOICE_OPTIONS,
	QUALITY_OPTIONS,
	SLIDESHOW_SIZE_OPTIONS,
	TRANSITION_OPTIONS,
} from './choices';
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
	showFor,
	splitList,
	uniqueIdOption,
	waitForCompletionProperty,
	webhookUrlField,
} from './common';
import { createJobItem } from './jobItem';
import type { ImageInput } from './media';
import { fileInputUrl, imageBinaryFields, parseUrlList, uploadAll } from './media';

const MAX_IMAGES = 100;

const volumeField = (displayName: string, name: string, defaultValue: number): INodeProperties => ({
	displayName,
	name,
	type: 'number',
	default: defaultValue,
	typeOptions: { minValue: 0, maxValue: 2, numberPrecision: 2 },
	description: '0 is silent, 1 is the original volume, 2 is double',
});

const createProperties: INodeProperties[] = [
	{
		displayName: 'Images From',
		name: 'imageSource',
		type: 'options',
		noDataExpression: true,
		default: 'urls',
		options: [
			{ name: 'Image URLs', value: 'urls' },
			{
				name: 'Binary Files',
				value: 'binary',
				description: 'Images an earlier node attached to the item',
			},
		],
	},
	{
		displayName: 'Image URLs',
		name: 'imageUrls',
		type: 'string',
		required: true,
		default: '',
		typeOptions: { rows: 4 },
		placeholder: 'e.g. https://example.com/photo1.jpg',
		description:
			'One image link per line, or a list from an earlier node. Up to 100 images, shown in order.',
		displayOptions: { show: { imageSource: ['urls'] } },
	},
	{
		displayName: 'Binary Fields',
		name: 'binaryFields',
		type: 'string',
		default: '',
		placeholder: 'e.g. data, image2',
		description:
			'Binary fields with the images, comma-separated. Leave empty to use every image on the item.',
		displayOptions: { show: { imageSource: ['binary'] } },
	},
	{
		displayName: 'Combine Items',
		name: 'combineItems',
		type: 'boolean',
		default: false,
		description:
			'Whether to make one slideshow from the images of all input items, in order, instead of one slideshow per item',
	},
	waitForCompletionProperty(
		'Whether to wait for the finished video. Turn off to get the queued job right away and pick it up later.',
	),
	...outputProperties,
	collection('Additional Fields', [
		{
			displayName: 'Captions',
			name: 'captions',
			type: 'options',
			default: 'off',
			options: CAPTION_OPTIONS,
			description: 'Word-level captions of the voiceover. Needs a voiceover.',
		},
		...captionStyleFields,
		{
			displayName: 'Custom Size',
			name: 'customSize',
			type: 'string',
			default: '',
			placeholder: 'e.g. 1080x1350',
			description: "Width x height in pixels, 240 to 2160 each. Overrides 'Size'.",
		},
		{
			displayName: 'Fit',
			name: 'fit',
			type: 'options',
			default: 'cover',
			options: [
				{
					name: 'Fill the Frame',
					value: 'cover',
					description: 'Crops images that have another shape',
				},
				{
					name: 'Show the Whole Image',
					value: 'contain',
					description: 'Adds bars where the shape differs',
				},
			],
		},
		{
			displayName: 'Frame Rate',
			name: 'fps',
			type: 'number',
			default: 30,
			typeOptions: { minValue: 24, maxValue: 60 },
		},
		languageCodeField('Spoken language of the voiceover, like en or es. Leave empty to detect it.'),
		{
			displayName: 'Motion',
			name: 'motion',
			type: 'options',
			default: 'kenburns',
			options: [
				{ name: 'Slow Zoom and Pan', value: 'kenburns' },
				{ name: 'None', value: 'none' },
			],
		},
		{
			displayName: 'Music',
			name: 'music',
			type: 'string',
			default: '',
			placeholder: 'e.g. https://example.com/track.mp3',
			description: 'Background music: an audio link, or the name of a binary field with the audio',
		},
		volumeField('Music Volume', 'musicVolume', 0.2),
		{
			displayName: 'Quality',
			name: 'quality',
			type: 'options',
			default: 'standard',
			options: QUALITY_OPTIONS,
		},
		{
			displayName: 'Seconds per Image',
			name: 'secondsPerImage',
			type: 'number',
			default: 3,
			typeOptions: { minValue: 0.5, maxValue: 60, numberPrecision: 1 },
			description: 'How long each image shows. With a voiceover, the images share its length.',
		},
		{
			displayName: 'Size',
			name: 'size',
			type: 'options',
			default: '9:16',
			options: SLIDESHOW_SIZE_OPTIONS,
		},
		{
			displayName: 'Transition',
			name: 'transition',
			type: 'options',
			default: 'fade',
			options: TRANSITION_OPTIONS,
		},
		{
			displayName: 'Transition Seconds',
			name: 'transitionSeconds',
			type: 'number',
			default: 0.5,
			typeOptions: { minValue: 0.1, maxValue: 2, numberPrecision: 1 },
		},
		{
			displayName: 'Voice',
			name: 'voice',
			type: 'options',
			default: 'luna',
			options: ENGLISH_VOICE_OPTIONS,
			description: "The AI voice that reads 'Voiceover Text'",
		},
		{
			displayName: 'Voiceover Audio',
			name: 'voiceoverAudio',
			type: 'string',
			default: '',
			placeholder: 'e.g. https://example.com/voice.mp3',
			description:
				'Your own voiceover: an audio link, or the name of a binary field with the audio',
		},
		{
			displayName: 'Voiceover Text',
			name: 'voiceoverText',
			type: 'string',
			default: '',
			typeOptions: { rows: 4 },
			description: 'Text an AI voice reads over the slideshow, up to 10,000 characters',
		},
		volumeField('Voiceover Volume', 'voiceoverVolume', 1),
		webhookUrlField,
	]),
	collection('Options', [
		downloadOutputsOption(['video', 'srt', 'vtt', 'ass', 'transcript']),
		maxWaitOption,
		uniqueIdOption,
	]),
];

export const slideshowProperties = showFor('slideshow', 'create', createProperties);

export async function createSlideshow(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	return await createJobItem(this, itemIndex, run, 'slideshow', async () =>
		slideshowBody(this, run.combinedItems ?? [itemIndex], run.abortSignal),
	);
}

export async function slideshowBody(
	context: IExecuteFunctions,
	itemIndexes: number[],
	abortSignal: AbortSignal,
): Promise<IDataObject> {
	const itemIndex = itemIndexes[0];
	const fields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
	const customSize = String(fields.customSize ?? '')
		.replace(/\s+/g, '')
		.toLowerCase();

	const transition =
		fields.transitionSeconds === undefined
			? fields.transition
			: { type: fields.transition ?? 'fade', seconds: fields.transitionSeconds };

	return assignDefined(
		{ images: await slideshowImages(context, itemIndexes, abortSignal) },
		{
			size: customSize || fields.size,
			fps: fields.fps,
			seconds_per_image: fields.secondsPerImage,
			transition,
			fit: fields.fit,
			motion: fields.motion,
			voiceover: await voiceover(context, itemIndex, fields, abortSignal),
			music: await audioInput(
				context,
				itemIndex,
				fields.music,
				fields.musicVolume,
				'Music',
				abortSignal,
			),
			captions: captionsValue(fields.captions, captionStyle(fields)),
			language: fields.language,
			quality: fields.quality,
			webhook_url: fields.webhookUrl,
		},
	);
}

async function slideshowImages(
	context: IExecuteFunctions,
	itemIndexes: number[],
	abortSignal: AbortSignal,
): Promise<ImageInput[]> {
	const firstItem = itemIndexes[0];
	const fromBinary = context.getNodeParameter('imageSource', firstItem) === 'binary';
	const tooMany = (count: number) =>
		new NodeOperationError(
			context.getNode(),
			`A slideshow takes up to ${MAX_IMAGES} images, not ${count}`,
			{
				itemIndex: firstItem,
			},
		);

	if (fromBinary) {
		const files = itemIndexes.flatMap((itemIndex) => {
			const requested = splitList(context.getNodeParameter('binaryFields', itemIndex, ''));
			return imageBinaryFields(context, itemIndex, requested).map((binaryField) => ({
				itemIndex,
				binaryField,
			}));
		});
		if (files.length === 0) {
			throw new NodeOperationError(context.getNode(), 'No images on the input', {
				itemIndex: firstItem,
				description: "Attach images with an earlier node, or set 'Images From' to 'Image URLs'.",
			});
		}
		if (files.length > MAX_IMAGES) throw tooMany(files.length);
		return await uploadAll(context, files, abortSignal);
	}

	const images = itemIndexes.flatMap((itemIndex) =>
		parseUrlList(context.getNodeParameter('imageUrls', itemIndex, '')),
	);
	if (images.length === 0) {
		throw new NodeOperationError(context.getNode(), 'Add at least one image URL', {
			itemIndex: firstItem,
		});
	}
	if (images.length > MAX_IMAGES) throw tooMany(images.length);
	return images;
}

async function voiceover(
	context: IExecuteFunctions,
	itemIndex: number,
	fields: IDataObject,
	abortSignal: AbortSignal,
): Promise<IDataObject | undefined> {
	const text = String(fields.voiceoverText ?? '').trim();
	const audio = String(fields.voiceoverAudio ?? '').trim();
	if (text && audio) {
		throw new NodeOperationError(
			context.getNode(),
			"Use 'Voiceover Text' or 'Voiceover Audio', not both",
			{
				itemIndex,
			},
		);
	}
	if (text) return assignDefined({ text }, { voice: fields.voice, volume: fields.voiceoverVolume });
	return await audioInput(
		context,
		itemIndex,
		audio,
		fields.voiceoverVolume,
		'Voiceover Audio',
		abortSignal,
	);
}

async function audioInput(
	context: IExecuteFunctions,
	itemIndex: number,
	value: unknown,
	volume: unknown,
	label: string,
	abortSignal: AbortSignal,
): Promise<IDataObject | undefined> {
	const input = String(value ?? '').trim();
	if (input === '') return undefined;
	const url = await fileInputUrl(context, itemIndex, input, label, abortSignal);
	return assignDefined({ url }, { volume: volume as number | undefined });
}
