import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { fetchJob } from '../transport/jobs';
import { shapeJob } from '../transport/output';
import { apiRequest } from '../transport/request';
import type { JobPage, ReelSdkJob } from '../transport/types';
import { JOB_STATUS_OPTIONS, JOB_TYPE_OPTIONS } from './choices';
import type { RunContext } from './common';
import {
	assignDefined,
	collection,
	downloadAllOutputsOption,
	maxWaitOption,
	outputProperties,
	readOutputSettings,
	readWaitSettings,
	showFor,
} from './common';
import { jobExecutionData } from './jobItem';

const JOB_ID = /^job_[A-Za-z0-9]+$/;
const PAGE_SIZE = 100;

const jobProperty: INodeProperties = {
	displayName: 'Job',
	name: 'jobId',
	type: 'resourceLocator',
	required: true,
	default: { mode: 'list', value: '' },
	description: 'The job to get',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a job...',
			typeOptions: { searchListMethod: 'searchJobs', searchable: false },
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. job_k3m9x0q1w2e3r4t5y6u7',
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '^\\s*job_[A-Za-z0-9]+\\s*$',
						errorMessage: 'Job IDs start with job_',
					},
				},
			],
		},
		{
			displayName: 'By URL',
			name: 'url',
			type: 'string',
			placeholder: 'e.g. https://api.reelsdk.com/v1/jobs/job_k3m9x0q1w2e3r4t5y6u7',
			extractValue: { type: 'regex', regex: '/jobs/(job_[A-Za-z0-9]+)' },
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '^https?://.*/jobs/job_[A-Za-z0-9]+.*$',
						errorMessage: 'Use a job link from ReelSDK',
					},
				},
			],
		},
	],
};

const getProperties: INodeProperties[] = [
	jobProperty,
	{
		displayName: 'Wait for Completion',
		name: 'waitForCompletion',
		type: 'boolean',
		default: false,
		description: 'Whether to wait until the job finishes',
	},
	...outputProperties,
	collection('Options', [
		downloadAllOutputsOption(
			"Whether to put the finished files on the item as binary data. The video goes in the 'data' field.",
		),
		maxWaitOption,
	]),
];

const getManyProperties: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1 },
		description: 'Max number of results to return',
		displayOptions: { show: { returnAll: [false] } },
	},
	...outputProperties,
	collection('Filters', [
		{
			displayName: 'Job Type',
			name: 'op',
			type: 'options',
			default: 'shorts',
			options: JOB_TYPE_OPTIONS,
		},
		{
			displayName: 'Made With',
			name: 'scope',
			type: 'options',
			default: 'account',
			options: [
				{
					name: 'Any Key or the Website',
					value: 'account',
					description: 'Every job in your ReelSDK account',
				},
				{ name: 'This API Key Only', value: 'key' },
			],
		},
		{
			displayName: 'Status',
			name: 'status',
			type: 'options',
			default: 'succeeded',
			options: JOB_STATUS_OPTIONS,
		},
	]),
];

export const jobProperties = [
	...showFor('job', 'get', getProperties),
	...showFor('job', 'getAll', getManyProperties),
];

export async function getJob(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;
	const wait = readWaitSettings(this, itemIndex, options, false);
	const outcome = await fetchJob(this, jobIdFrom(this, itemIndex), wait, run.abortSignal);

	return [
		await jobExecutionData(this, outcome, {
			output: readOutputSettings(this, itemIndex),
			wait,
			download: options.downloadOutputs === true ? 'all' : undefined,
			pairedItem: [{ item: itemIndex }],
			abortSignal: run.abortSignal,
		}),
	];
}

export async function getManyJobs(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	const returnAll = this.getNodeParameter('returnAll', itemIndex, false) as boolean;
	const limit = returnAll
		? Number.POSITIVE_INFINITY
		: (this.getNodeParameter('limit', itemIndex, 50) as number);
	const filters = this.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	const output = readOutputSettings(this, itemIndex);

	const jobs: ReelSdkJob[] = [];
	let cursor: string | undefined;
	do {
		const { body } = await apiRequest<JobPage>(this, {
			method: 'GET',
			path: '/v1/jobs',
			qs: assignDefined(
				{ limit: Math.min(PAGE_SIZE, limit - jobs.length) },
				{ status: filters.status, op: filters.op, scope: filters.scope, cursor },
			),
			resendable: true,
			abortSignal: run.abortSignal,
		});
		jobs.push(...(body.jobs ?? []));
		cursor = body.next_cursor ?? undefined;
	} while (cursor && jobs.length < limit);

	return jobs.slice(0, limit).map((job) => ({
		json: shapeJob(job, output.mode, output.fields),
		pairedItem: { item: itemIndex },
	}));
}

function jobIdFrom(context: IExecuteFunctions, itemIndex: number): string {
	const value = context.getNodeParameter('jobId', itemIndex, '', { extractValue: true });
	const text = String(value ?? '').trim();

	// A pasted job link or poll URL still carries the ID, so we pick it out
	const jobId = /\bjob_[A-Za-z0-9]+/.exec(text)?.[0] ?? text;
	if (!JOB_ID.test(jobId)) {
		throw new NodeOperationError(context.getNode(), `'${jobId}' isn't a ReelSDK job ID`, {
			itemIndex,
			description: 'Job IDs start with job_, like the id field of a ReelSDK step.',
		});
	}
	return jobId;
}
