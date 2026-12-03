import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';

import { ReelSdkApiError } from './errors';
import { apiResult } from './request';
import type { ReelSdkRequest } from './request';
import type { JobEnvelope, JobOp, ReelSdkJob } from './types';

const MAX_SERVER_WAIT_S = 280;
const MIN_REQUEST_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_GRACE_MS = 20_000;
const MIN_RETRY_BUDGET_MS = 120_000;

export interface WaitSettings {
	enabled: boolean;
	maxWaitMs: number;
}

export interface CreateJobRequest {
	op: JobOp;
	body: IDataObject;
	idempotencyKey: string;
	automaticKey: boolean;
}

export interface JobOutcome {
	job: ReelSdkJob;
	timedOut: boolean;
	replayed: boolean;
}

export const isFinished = (job: ReelSdkJob): boolean =>
	job.status === 'succeeded' || job.status === 'failed';

export const jobPath = (jobId: string): string => `/v1/jobs/${encodeURIComponent(jobId)}`;

export async function startJob(
	context: IExecuteFunctions,
	request: CreateJobRequest,
	wait: WaitSettings,
	abortSignal?: AbortSignal,
): Promise<JobOutcome> {
	const deadline = Date.now() + (wait.enabled ? wait.maxWaitMs : 0);

	const created = await apiResult<JobEnvelope>(context, {
		method: 'POST',
		path: `/v1/${request.op}`,
		body: request.body,
		headers: { 'Idempotency-Key': request.idempotencyKey },
		...longPoll(deadline),
		// A key at its job limit waits for a free slot, even when we don't wait for the video
		retryBudgetMs: Math.max(MIN_RETRY_BUDGET_MS, wait.maxWaitMs),
		abortSignal,
	});

	let job: ReelSdkJob;
	let replayed: boolean;
	if (created.ok) {
		job = created.response.body.job;
		replayed = created.response.headers['idempotent-replayed'] === 'true';
	} else {
		// Our automatic key only repeats when n8n retries this very step, so its first job is ours to pick up
		const firstJobId = request.automaticKey ? reusedKeyJobId(created.error) : undefined;
		if (firstJobId === undefined) throw created.error;
		job = await readJob(context, firstJobId, deadline, abortSignal);
		replayed = true;
	}

	if (!wait.enabled) return { job, timedOut: false, replayed };

	const outcome = await waitForJob(context, job, deadline, abortSignal);
	if (outcome.job.status === 'failed') throw jobFailure(outcome.job);
	return { ...outcome, replayed };
}

export async function fetchJob(
	context: IExecuteFunctions,
	jobId: string,
	wait: WaitSettings,
	abortSignal?: AbortSignal,
): Promise<JobOutcome> {
	const deadline = Date.now() + (wait.enabled ? wait.maxWaitMs : 0);
	const job = await readJob(context, jobId, deadline, abortSignal);
	if (!wait.enabled) return { job, timedOut: false, replayed: false };
	return { ...(await waitForJob(context, job, deadline, abortSignal)), replayed: false };
}

export function jobFailure(job: ReelSdkJob): ReelSdkApiError {
	const error = job.error ?? { code: 'JOB_FAILED', message: 'The job failed' };
	return new ReelSdkApiError(422, { error, job });
}

async function waitForJob(
	context: IExecuteFunctions,
	job: ReelSdkJob,
	deadline: number,
	abortSignal?: AbortSignal,
): Promise<Pick<JobOutcome, 'job' | 'timedOut'>> {
	let current = job;
	while (!isFinished(current)) {
		if (serverWaitSeconds(deadline) === 0) return { job: current, timedOut: true };
		current = await readJob(context, current.id, deadline, abortSignal);
	}
	return { job: current, timedOut: false };
}

async function readJob(
	context: IExecuteFunctions,
	jobId: string,
	deadline: number,
	abortSignal?: AbortSignal,
): Promise<ReelSdkJob> {
	const result = await apiResult<JobEnvelope>(context, {
		method: 'GET',
		path: jobPath(jobId),
		...longPoll(deadline),
		abortSignal,
	});
	if (result.ok) return result.response.body.job;

	// A failed job answers with its error status and the job itself
	if (result.error.failedJob) return result.error.failedJob;
	throw result.error;
}

function reusedKeyJobId(error: ReelSdkApiError): string | undefined {
	if (error.code !== 'IDEMPOTENCY_KEY_REUSED') return undefined;
	const jobId = error.body.error?.job_id;
	return typeof jobId === 'string' && jobId !== '' ? jobId : undefined;
}

function serverWaitSeconds(deadline: number): number {
	return Math.max(0, Math.min(MAX_SERVER_WAIT_S, Math.floor((deadline - Date.now()) / 1000)));
}

function longPoll(
	deadline: number,
): Pick<ReelSdkRequest, 'qs' | 'timeoutMs' | 'retryBudgetMs' | 'resendable'> {
	const waitS = serverWaitSeconds(deadline);
	return {
		qs: { wait: waitS },
		timeoutMs: Math.max(MIN_REQUEST_TIMEOUT_MS, waitS * 1000 + REQUEST_TIMEOUT_GRACE_MS),
		retryBudgetMs: Math.max(MIN_RETRY_BUDGET_MS, deadline - Date.now()),
		resendable: true,
	};
}
