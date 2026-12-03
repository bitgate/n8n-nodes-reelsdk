import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	IPairedItemData,
} from 'n8n-workflow';

import { downloadJobOutputs } from '../transport/files';
import { automaticKey, keyFromUniqueId } from '../transport/idempotency';
import { startJob } from '../transport/jobs';
import type { JobOutcome, WaitSettings } from '../transport/jobs';
import { shapeJob } from '../transport/output';
import type { OutputMode } from '../transport/output';
import type { JobOp } from '../transport/types';
import type { RunContext } from './common';
import { readOutputSettings, readWaitSettings } from './common';

export interface JobItemSettings {
	output: { mode: OutputMode; fields: string[] };
	wait: WaitSettings;
	download?: string[] | 'all';
	pairedItem: IPairedItemData[];
	abortSignal: AbortSignal;
}

export async function createJobItem(
	context: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
	op: JobOp,
	buildBody: () => Promise<IDataObject>,
): Promise<INodeExecutionData[]> {
	const options = context.getNodeParameter('options', itemIndex, {}) as IDataObject;
	const uniqueId = String(options.uniqueId ?? '').trim();
	const idempotencyKey = uniqueId
		? keyFromUniqueId(op, uniqueId)
		: automaticKey(context, op, itemIndex);

	const body = await buildBody();
	const outcome = await startJob(
		context,
		{ op, body, idempotencyKey, automaticKey: uniqueId === '' },
		readWaitSettings(context, itemIndex, options, true),
		run.abortSignal,
	);

	return [
		await jobExecutionData(context, outcome, {
			output: readOutputSettings(context, itemIndex),
			wait: readWaitSettings(context, itemIndex, options, true),
			download: downloadSelection(options.downloadOutputs),
			pairedItem: (run.combinedItems ?? [itemIndex]).map((item) => ({ item })),
			abortSignal: run.abortSignal,
		}),
	];
}

export async function jobExecutionData(
	context: IExecuteFunctions,
	outcome: JobOutcome,
	settings: JobItemSettings,
): Promise<INodeExecutionData> {
	const json = shapeJob(outcome.job, settings.output.mode, settings.output.fields);
	if (outcome.timedOut) {
		const minutes = Math.round(settings.wait.maxWaitMs / 60_000);
		json.note = `Not finished after ${minutes} minute${minutes === 1 ? '' : 's'}. The job keeps running: get it later with Job > Get.`;
	}
	if (outcome.replayed) json.replayed = true;

	const item: INodeExecutionData = { json, pairedItem: settings.pairedItem };
	if (settings.download && outcome.job.status === 'succeeded') {
		const binary = await downloadJobOutputs(
			context,
			outcome.job,
			settings.download,
			settings.abortSignal,
		);
		if (Object.keys(binary).length > 0) item.binary = binary;
	}
	return item;
}

export function downloadSelection(value: unknown): string[] | 'all' | undefined {
	if (value === true) return 'all';
	if (Array.isArray(value) && value.length > 0) return value.map(String);
	return undefined;
}
