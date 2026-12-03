import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

import { version } from '../package.json';

const UTM = 'utm_source=n8n&utm_medium=integration';

export class ReelSdkApi implements ICredentialType {
	name = 'reelSdkApi';

	displayName = 'ReelSDK API';

	icon: Icon = { light: 'file:../icons/reelsdk.svg', dark: 'file:../icons/reelsdk.dark.svg' };

	documentationUrl = 'https://reelsdk.com/integrations/n8n?utm_source=n8n&utm_medium=integration';

	properties: INodeProperties[] = [
		{
			displayName: `<a href="https://reelsdk.com/dashboard/keys?${UTM}" target="_blank">Get your API key</a> from the ReelSDK dashboard. New accounts start with free credit.`,
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'e.g. rsdk_live_...',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.reelsdk.com',
			url: '/v1/me',
			headers: { 'Reelsdk-Client': `reelsdk-n8n/${version}` },
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message: 'ReelSDK rejected this API key. Copy a key from reelsdk.com/dashboard/keys.',
				},
			},
		],
	};
}
