import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { downloadFile, uploadBinary } from '../transport/files';
import type { RunContext } from './common';
import { collection, requireText, showFor } from './common';

const fileNameOption: INodeProperties = {
	displayName: 'File Name',
	name: 'fileName',
	type: 'string',
	default: '',
	placeholder: 'e.g. clip.mp4',
	description: 'Defaults to the name of the file',
};

const uploadProperties: INodeProperties[] = [
	{
		displayName: 'Input Binary Field',
		name: 'binaryField',
		type: 'string',
		required: true,
		default: 'data',
		hint: 'The name of the input binary field with the file to upload',
	},
	collection('Options', [fileNameOption]),
];

const downloadProperties: INodeProperties[] = [
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. https://api.reelsdk.com/f/...',
		description: 'A file link from a ReelSDK job, like its video URL',
	},
	{
		displayName: 'Put Output File in Field',
		name: 'binaryPropertyName',
		type: 'string',
		required: true,
		default: 'data',
		hint: 'The name of the output binary field to put the file in',
	},
	collection('Options', [fileNameOption]),
];

export const fileProperties = [
	...showFor('file', 'upload', uploadProperties),
	...showFor('file', 'download', downloadProperties),
];

export async function uploadFile(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	const binaryField = this.getNodeParameter('binaryField', itemIndex, 'data') as string;
	const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;
	const upload = await uploadBinary(this, itemIndex, binaryField, {
		fileName: options.fileName ? String(options.fileName) : undefined,
		abortSignal: run.abortSignal,
	});
	return [{ json: { ...upload }, pairedItem: { item: itemIndex } }];
}

export async function downloadFileFromUrl(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	const url = requireText(
		this,
		itemIndex,
		this.getNodeParameter('url', itemIndex, ''),
		'Add the URL of the file',
	);
	if (!/^https?:\/\//i.test(url)) {
		throw new NodeOperationError(this.getNode(), `'${url}' isn't a file link`, {
			itemIndex,
			description: 'Use a link that starts with https://, like the video URL of a ReelSDK job.',
		});
	}

	const field = this.getNodeParameter('binaryPropertyName', itemIndex, 'data') as string;
	const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;
	const file = await downloadFile(this, url, {
		fileName: options.fileName ? String(options.fileName) : undefined,
		abortSignal: run.abortSignal,
	});

	const item = this.getInputData()[itemIndex];
	return [
		{
			json: item?.json ?? {},
			binary: { ...(item?.binary ?? {}), [field]: file },
			pairedItem: { item: itemIndex },
		},
	];
}
