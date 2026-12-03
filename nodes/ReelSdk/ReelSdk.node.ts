import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { captionsProperties } from './actions/captions';
import { ffmpegProperties } from './actions/ffmpeg';
import { fileProperties } from './actions/file';
import { jobProperties } from './actions/job';
import { runOperations } from './actions/router';
import { shortProperties } from './actions/short';
import { slideshowProperties } from './actions/slideshow';
import { getFormats, searchJobs } from './methods';

const resourceProperties: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		default: 'short',
		options: [
			{ name: 'Account', value: 'account' },
			{ name: 'Caption', value: 'captions' },
			{ name: 'FFmpeg', value: 'ffmpeg' },
			{ name: 'File', value: 'file' },
			{ name: 'Job', value: 'job' },
			{ name: 'Short', value: 'short' },
			{ name: 'Slideshow', value: 'slideshow' },
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['account'] } },
		default: 'get',
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get account',
				description: 'Get the account, the API key in use and the credit balance',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['captions'] } },
		default: 'add',
		options: [
			{
				name: 'Add',
				value: 'add',
				action: 'Add captions to a video',
				description: 'Burn word-level captions into a video and get SRT, VTT and ASS caption files',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['ffmpeg'] } },
		default: 'run',
		options: [
			{
				name: 'Run',
				value: 'run',
				action: 'Run an ffmpeg command',
				description: 'Run an FFmpeg command in the cloud on files from links or earlier nodes',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['file'] } },
		default: 'upload',
		options: [
			{
				name: 'Download',
				value: 'download',
				action: 'Download a file',
				description: 'Download a job file, like the finished video, as binary data',
			},
			{
				name: 'Upload',
				value: 'upload',
				action: 'Upload a file',
				description: 'Upload binary data and get a link that ReelSDK jobs can use for 7 days',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['job'] } },
		default: 'get',
		options: [
			{
				name: 'Get',
				value: 'get',
				action: 'Get a job',
				description:
					'Get a job with its status and file links, and wait for it to finish if needed',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many jobs',
				description: 'Get jobs, newest first',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['short'] } },
		default: 'create',
		options: [
			{
				name: 'Create',
				value: 'create',
				action: 'Create a short',
				description:
					'Turn a topic or script into a finished vertical video with AI images, voiceover, music and captions',
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['slideshow'] } },
		default: 'create',
		options: [
			{
				name: 'Create',
				value: 'create',
				action: 'Create a slideshow',
				description: 'Turn images into a video with transitions, music, voiceover and captions',
			},
		],
	},
];

export class ReelSdk implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'ReelSDK',
		name: 'reelSdk',
		icon: { light: 'file:../../icons/reelsdk.svg', dark: 'file:../../icons/reelsdk.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
		description: 'Make AI shorts, slideshows and captioned videos, and run FFmpeg in the cloud',
		defaults: { name: 'ReelSDK' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'reelSdkApi', required: true }],
		properties: [
			...resourceProperties,
			...shortProperties,
			...slideshowProperties,
			...captionsProperties,
			...ffmpegProperties,
			...jobProperties,
			...fileProperties,
		],
	};

	methods = {
		loadOptions: { getFormats },
		listSearch: { searchJobs },
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return [await runOperations(this)];
	}
}
