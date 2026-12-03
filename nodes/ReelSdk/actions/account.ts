import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';

import { apiRequest } from '../transport/request';
import type { RunContext } from './common';

export async function getAccount(
	this: IExecuteFunctions,
	itemIndex: number,
	run: RunContext,
): Promise<INodeExecutionData[]> {
	const { body } = await apiRequest<IDataObject>(this, {
		method: 'GET',
		path: '/v1/me',
		resendable: true,
		abortSignal: run.abortSignal,
	});
	return [{ json: body, pairedItem: { item: itemIndex } }];
}
