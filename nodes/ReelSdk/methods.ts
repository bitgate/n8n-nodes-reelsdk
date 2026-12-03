import type {
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodePropertyOptions,
} from 'n8n-workflow';

import { FALLBACK_FORMATS } from './actions/choices';
import { assignDefined } from './actions/common';
import { API_BASE_URL, CLIENT_HEADERS } from './transport/constants';
import { toNodeError } from './transport/errors';
import { apiRequest } from './transport/request';
import type { JobPage, ReelSdkJob } from './transport/types';

const JOB_LIST_PAGE_SIZE = 50;
const DASHBOARD_JOB_URL = 'https://reelsdk.com/dashboard/jobs/';

const OP_LABELS: Record<string, string> = {
	shorts: 'Short',
	slideshow: 'Slideshow',
	captions: 'Captions',
	ffmpeg: 'FFmpeg',
};

interface FormatEntry {
	id?: string;
	name?: string;
	description?: string;
	retired?: boolean;
}

const titleCase = (text: string): string => text.replace(/\b\w/g, (letter) => letter.toUpperCase());

export async function getFormats(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	let formats = FALLBACK_FORMATS;
	try {
		const response = (await this.helpers.httpRequest({
			method: 'GET',
			url: `${API_BASE_URL}/shorts/formats.json`,
			headers: CLIENT_HEADERS,
			json: true,
			timeout: 10_000,
		})) as { formats?: FormatEntry[] };

		const live = (response?.formats ?? []).filter(
			(format): format is Required<Pick<FormatEntry, 'id' | 'name'>> & FormatEntry =>
				Boolean(format?.id && format.name && !format.retired),
		);
		if (live.length > 0) {
			formats = live.map((format) => ({
				id: format.id,
				name: format.name,
				description: format.description ?? '',
			}));
		}
	} catch (error) {
		this.logger.debug(
			`ReelSDK formats unavailable, using the built-in list: ${(error as Error).message}`,
		);
	}

	return [
		{ name: 'None', value: '', description: 'Set the style, voice and music yourself' },
		...formats.map((format) => ({
			name: titleCase(format.name),
			value: format.id,
			description: format.description,
		})),
	];
}

export async function searchJobs(
	this: ILoadOptionsFunctions,
	_filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	try {
		const { body } = await apiRequest<JobPage>(this, {
			method: 'GET',
			path: '/v1/jobs',
			qs: assignDefined({ limit: JOB_LIST_PAGE_SIZE }, { cursor: paginationToken }),
			resendable: true,
		});
		return {
			results: (body.jobs ?? []).map((job) => ({
				name: jobLabel(job),
				value: job.id,
				url: `${DASHBOARD_JOB_URL}${encodeURIComponent(job.id)}`,
			})),
			paginationToken: body.next_cursor ?? undefined,
		};
	} catch (error) {
		throw toNodeError(this.getNode(), error);
	}
}

function jobLabel(job: ReelSdkJob): string {
	const title =
		typeof job.result?.title === 'string' && job.result.title ? job.result.title : job.id;
	const createdAt =
		typeof job.created_at === 'string' ? job.created_at.slice(0, 16).replace('T', ' ') : '';
	const details = [job.status, createdAt].filter(Boolean).join(', ');
	return `${OP_LABELS[job.op] ?? job.op}: ${title} (${details})`;
}
