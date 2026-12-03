import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import type { WaitSettings } from '../transport/jobs';
import { SELECTABLE_FIELDS } from '../transport/output';
import type { OutputMode } from '../transport/output';
import {
	CAPTION_FONT_OPTIONS,
	CAPTION_POSITION_OPTIONS,
	DOWNLOAD_CHOICES,
	OUTPUT_FIELD_LABELS,
} from './choices';

export interface RunContext {
	abortSignal: AbortSignal;
	combinedItems?: number[];
}

export const DEFAULT_MAX_WAIT_MINUTES = 15;

export function showFor(
	resource: string,
	operation: string,
	properties: INodeProperties[],
): INodeProperties[] {
	return properties.map((property) => ({
		...property,
		displayOptions: {
			...property.displayOptions,
			show: { ...property.displayOptions?.show, resource: [resource], operation: [operation] },
		},
	}));
}

export function collection(
	displayName: 'Additional Fields' | 'Options' | 'Filters',
	options: INodeProperties[],
): INodeProperties {
	const name = displayName === 'Additional Fields' ? 'additionalFields' : displayName.toLowerCase();
	const placeholder =
		displayName === 'Options'
			? 'Add option'
			: displayName === 'Filters'
				? 'Add filter'
				: 'Add field';
	return {
		displayName,
		name,
		type: 'collection',
		placeholder,
		default: {},
		options: [...options].sort((a, b) => a.displayName.localeCompare(b.displayName)),
	};
}

export const waitForCompletionProperty = (description: string): INodeProperties => ({
	displayName: 'Wait for Completion',
	name: 'waitForCompletion',
	type: 'boolean',
	default: true,
	description,
});

export const outputProperties: INodeProperties[] = [
	{
		displayName: 'Output',
		name: 'output',
		type: 'options',
		default: 'simplified',
		options: [
			{
				name: 'Simplified',
				value: 'simplified',
				description: 'The links and the fields people use most',
			},
			{ name: 'Raw', value: 'raw', description: 'Every field of the job' },
			{ name: 'Selected Fields', value: 'selected', description: 'Only the fields you pick' },
		],
	},
	{
		displayName: 'Fields',
		name: 'fields',
		type: 'multiOptions',
		default: [],
		description: 'The fields to return. The job ID is always included.',
		options: SELECTABLE_FIELDS.map((field) => ({
			name: OUTPUT_FIELD_LABELS[field] ?? field,
			value: field,
		})),
		displayOptions: { show: { output: ['selected'] } },
	},
];

export const maxWaitOption: INodeProperties = {
	displayName: 'Max Wait (Minutes)',
	name: 'maxWaitMinutes',
	type: 'number',
	default: DEFAULT_MAX_WAIT_MINUTES,
	typeOptions: { minValue: 1 },
	description:
		"How long to wait before returning the job unfinished. Only used when 'Wait for Completion' is on.",
};

export const uniqueIdOption: INodeProperties = {
	displayName: 'Unique ID',
	name: 'uniqueId',
	type: 'string',
	default: '',
	placeholder: 'e.g. row42',
	description:
		'Map your row, record or file ID. Running the same ID again within 24 hours returns the first video instead of making and charging a second one.',
};

export const webhookUrlField: INodeProperties = {
	displayName: 'Webhook URL',
	name: 'webhookUrl',
	type: 'string',
	default: '',
	placeholder: 'e.g. https://example.com/hooks/reelsdk',
	description: 'An https address that also gets the finished job, signed by ReelSDK',
};

export const downloadOutputsOption = (choices: string[]): INodeProperties => ({
	displayName: 'Download Outputs',
	name: 'downloadOutputs',
	type: 'multiOptions',
	default: [],
	options: choices.map((choice) => DOWNLOAD_CHOICES[choice]),
	description:
		"Files to put on the item as binary data, ready for upload nodes. The video goes in the 'data' field.",
});

export const downloadAllOutputsOption = (description: string): INodeProperties => ({
	displayName: 'Download Outputs',
	name: 'downloadOutputs',
	type: 'boolean',
	default: false,
	description,
});

export const languageCodeField = (description: string): INodeProperties => ({
	displayName: 'Language',
	name: 'language',
	type: 'string',
	default: '',
	placeholder: 'e.g. en',
	description,
});

const CAPTION_STYLE_KEYS: Record<string, string> = {
	captionFont: 'font',
	captionPosition: 'position',
	captionMaxWords: 'max_words',
	captionUppercase: 'uppercase',
	captionTextColor: 'text_color',
	captionHighlightColor: 'highlight_color',
	captionOutlineColor: 'outline_color',
	captionSize: 'size',
};

export const captionStyleFields: INodeProperties[] = [
	{
		displayName: 'Caption Font',
		name: 'captionFont',
		type: 'options',
		default: 'Montserrat',
		options: CAPTION_FONT_OPTIONS,
	},
	{
		displayName: 'Caption Position',
		name: 'captionPosition',
		type: 'options',
		default: 'bottom',
		options: CAPTION_POSITION_OPTIONS,
	},
	{
		displayName: 'Caption Words at Once',
		name: 'captionMaxWords',
		type: 'number',
		default: 3,
		typeOptions: { minValue: 1, maxValue: 8 },
		description: 'How many words show on screen at the same time, 1 to 8',
	},
	{
		displayName: 'Caption Uppercase',
		name: 'captionUppercase',
		type: 'boolean',
		default: true,
		description: 'Whether to write the captions in capital letters',
	},
	{
		displayName: 'Caption Text Color',
		name: 'captionTextColor',
		type: 'color',
		default: '#FFFFFF',
	},
	{
		displayName: 'Caption Highlight Color',
		name: 'captionHighlightColor',
		type: 'color',
		default: '#FFE14D',
		description: 'Color of the word being spoken',
	},
	{
		displayName: 'Caption Outline Color',
		name: 'captionOutlineColor',
		type: 'color',
		default: '#000000',
	},
	{
		displayName: 'Caption Size',
		name: 'captionSize',
		type: 'number',
		default: 1,
		typeOptions: { minValue: 0.5, maxValue: 2, numberPrecision: 2 },
		description: 'Text size compared to the preset, from 0.5 to 2',
	},
];

export function captionStyle(fields: IDataObject): IDataObject | undefined {
	const style: IDataObject = {};
	for (const [field, key] of Object.entries(CAPTION_STYLE_KEYS)) {
		const value = fields[field];
		if (value === undefined || value === null || value === '') continue;
		style[key] =
			typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) ? value.toUpperCase() : value;
	}
	return Object.keys(style).length > 0 ? style : undefined;
}

export function captionsValue(
	preset: unknown,
	style: IDataObject | undefined,
): IDataObject | string | boolean | undefined {
	if (preset === 'off') return false;
	const presetName = typeof preset === 'string' && preset !== '' ? preset : undefined;
	if (style) return { ...(presetName ? { preset: presetName } : {}), ...style };
	return presetName;
}

export function assignDefined(target: IDataObject, values: IDataObject): IDataObject {
	for (const [key, value] of Object.entries(values)) {
		if (value !== undefined && value !== null && value !== '') target[key] = value;
	}
	return target;
}

export function requireText(
	context: IExecuteFunctions,
	itemIndex: number,
	value: unknown,
	message: string,
): string {
	const text = value === undefined || value === null ? '' : String(value).trim();
	if (text === '') throw new NodeOperationError(context.getNode(), message, { itemIndex });
	return text;
}

export function readWaitSettings(
	context: IExecuteFunctions,
	itemIndex: number,
	options: IDataObject,
	enabledByDefault: boolean,
): WaitSettings {
	const enabled = context.getNodeParameter(
		'waitForCompletion',
		itemIndex,
		enabledByDefault,
	) as boolean;
	const minutes = Number(options.maxWaitMinutes ?? DEFAULT_MAX_WAIT_MINUTES);
	const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_MAX_WAIT_MINUTES;
	return { enabled, maxWaitMs: safeMinutes * 60_000 };
}

export function readOutputSettings(
	context: IExecuteFunctions,
	itemIndex: number,
): { mode: OutputMode; fields: string[] } {
	const mode = context.getNodeParameter('output', itemIndex, 'simplified') as OutputMode;
	const fields =
		mode === 'selected' ? (context.getNodeParameter('fields', itemIndex, []) as string[]) : [];
	return { mode, fields };
}

export function splitList(value: unknown): string[] {
	if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean);
	if (value === undefined || value === null) return [];
	return String(value)
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean);
}
