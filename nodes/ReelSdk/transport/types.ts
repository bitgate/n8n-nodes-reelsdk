export const JOB_OPS = ['shorts', 'slideshow', 'captions', 'ffmpeg'] as const;
export type JobOp = (typeof JOB_OPS)[number];

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface ReelSdkJob {
	id: string;
	op: string;
	status: JobStatus;
	stage?: string | null;
	outputs?: Record<string, string> | null;
	result?: { title?: string; post_caption?: string; [key: string]: unknown } | null;
	error?: { code: string; message: string } | null;
	poll_url?: string;
	[key: string]: unknown;
}

export interface ApiIssue {
	path?: string;
	message?: string;
}

export interface ApiErrorDetails {
	code?: string;
	message?: string;
	request_id?: string;
	issues?: ApiIssue[];
	top_up_url?: string;
	billing_url?: string;
	[key: string]: unknown;
}

export interface ApiErrorBody {
	error?: ApiErrorDetails;
	job?: ReelSdkJob;
}

export interface JobEnvelope {
	job: ReelSdkJob;
}

export interface JobPage {
	jobs: ReelSdkJob[];
	next_cursor: string | null;
}

export interface Upload {
	url: string;
	bytes: number;
	content_type: string;
	expires_at: string;
}

export interface MultipartUpload {
	upload_id: string;
	url: string;
	part_size: number;
	parts: number;
	expires_at: string;
}

export interface WebhookSubscription {
	id: string;
	url: string;
	events: string[];
	ops?: string[] | null;
	scope: string;
	status?: string;
	secret?: string;
	[key: string]: unknown;
}
