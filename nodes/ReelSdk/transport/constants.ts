import { version } from '../../../package.json';

export const API_BASE_URL = 'https://api.reelsdk.com';
export const CREDENTIAL_TYPE = 'reelSdkApi';
export const CLIENT_NAME = `reelsdk-n8n/${version}`;

export const CLIENT_HEADERS: Record<string, string> = {
	'User-Agent': CLIENT_NAME,
	'Reelsdk-Client': CLIENT_NAME,
};

const UTM = 'utm_source=n8n&utm_medium=integration';
export const API_KEYS_URL = `https://reelsdk.com/dashboard/keys?${UTM}`;
export const BILLING_URL = `https://reelsdk.com/dashboard/billing?${UTM}`;
export const DOCS_URL = `https://reelsdk.com/docs?${UTM}`;
