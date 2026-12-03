import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { ReelSdkApiError, toNodeError } from '../transport/errors';
import type { NodeError } from '../transport/errors';
import { forEachConcurrently, linkedAbortController } from '../transport/pool';
import { getAccount } from './account';
import { addCaptions } from './captions';
import type { RunContext } from './common';
import { runFfmpeg } from './ffmpeg';
import { downloadFileFromUrl, uploadFile } from './file';
import { getJob, getManyJobs } from './job';
import { createShort } from './short';
import { createSlideshow } from './slideshow';

type Operation = (
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
) => Promise<INodeExecutionData[]>;

const OPERATIONS: Record<string, Record<string, Operation>> = {
	account: { get: getAccount },
	captions: { add: addCaptions },
	ffmpeg: { run: runFfmpeg },
	file: { upload: uploadFile, download: downloadFileFromUrl },
	job: { get: getJob, getAll: getManyJobs },
	short: { create: createShort },
	slideshow: { create: createSlideshow },
};

// Renders match the per-key limit of three running jobs, lighter calls go wider
const CONCURRENCY: Record<string, number> = {
	account: 4,
	captions: 3,
	ffmpeg: 3,
	file: 4,
	job: 8,
	short: 3,
	slideshow: 3,
};

export async function runOperations(context: IExecuteFunctions): Promise<INodeExecutionData[]> {
	const items = context.getInputData();
	const resource = context.getNodeParameter('resource', 0) as string;
	const operation = context.getNodeParameter('operation', 0) as string;
	const handler = OPERATIONS[resource]?.[operation];
	if (!handler) {
		throw new NodeOperationError(
			context.getNode(),
			`ReelSDK can't do '${operation}' on '${resource}'`,
		);
	}

	const controller = linkedAbortController(context.getExecutionCancelSignal?.());
	if (resource === 'slideshow' && context.getNodeParameter('combineItems', 0, false) === true) {
		const combinedItems = items.map((_, index) => index);
		return await runItem(context, handler, 0, { abortSignal: controller.signal, combinedItems });
	}

	const results = new Array<INodeExecutionData[]>(items.length);
	let failure: unknown;
	await forEachConcurrently(items.length, CONCURRENCY[resource] ?? 1, async (itemIndex) => {
		if (failure !== undefined) return;
		try {
			results[itemIndex] = await runItem(context, handler, itemIndex, {
				abortSignal: controller.signal,
			});
		} catch (error) {
			// The first failure stops the run, the cancellations it causes don't replace it
			if (failure === undefined) failure = error;
			controller.abort();
		}
	});

	if (failure !== undefined) throw failure;
	return results.flat();
}

async function runItem(
	context: IExecuteFunctions,
	handler: Operation,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	try {
		return await handler.call(context, itemIndex, run);
	} catch (error) {
		const nodeError = toNodeError(context.getNode(), error, {
			itemIndex,
			uniqueIdSet: hasUniqueId(context, itemIndex),
		});
		if (nodeError.context && nodeError.context.itemIndex === undefined)
			nodeError.context.itemIndex = itemIndex;
		if (!context.continueOnFail()) throw nodeError;

		const pairedItem = (run.combinedItems ?? [itemIndex]).map((item) => ({ item }));
		return [{ json: errorJson(nodeError, error), pairedItem }];
	}
}

function errorJson(nodeError: NodeError, original: unknown): IDataObject {
	const json: IDataObject = { error: nodeError.message };
	if (nodeError.description) json.error_description = nodeError.description;
	if (original instanceof ReelSdkApiError) {
		json.error_code = original.code;
		if (original.failedJob) json.job_id = original.failedJob.id;
	}
	return json;
}

function hasUniqueId(context: IExecuteFunctions, itemIndex: number): boolean {
	const value = context.getNodeParameter('options.uniqueId', itemIndex, '') as unknown;
	return typeof value === 'string' ? value.trim() !== '' : value !== undefined && value !== null;
}
