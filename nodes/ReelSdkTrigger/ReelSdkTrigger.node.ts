import type {
	IDataObject,
	IHookFunctions,
	INode,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { JOB_TYPE_OPTIONS } from '../ReelSdk/actions/choices';
import { assignDefined } from '../ReelSdk/actions/common';
import { ReelSdkApiError, toNodeError } from '../ReelSdk/transport/errors';
import { rawOutput, simplifiedOutput } from '../ReelSdk/transport/output';
import { apiRequest } from '../ReelSdk/transport/request';
import type { ReelSdkContext } from '../ReelSdk/transport/request';
import { verifySignature } from '../ReelSdk/transport/signature';
import { JOB_OPS } from '../ReelSdk/transport/types';
import type { ReelSdkJob, WebhookSubscription } from '../ReelSdk/transport/types';

interface SubscriptionState {
	webhookId?: string;
	webhookSecret?: string;
	recentDeliveries?: string[];
}

interface DesiredSubscription {
	url: string;
	events: string[];
	ops: string[];
	scope: string;
}

const EVENTS = ['job.succeeded', 'job.failed'];
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_REMEMBERED_DELIVERIES = 100;

export class ReelSdkTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'ReelSDK Trigger',
		name: 'reelSdkTrigger',
		icon: { light: 'file:../../icons/reelsdk.svg', dark: 'file:../../icons/reelsdk.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle:
			'={{ $parameter["events"].includes("job.failed") ? "Video finished or failed" : "Video finished" }}',
		description:
			'Make AI shorts, slideshows and captioned videos, and start workflows when they are ready',
		defaults: { name: 'ReelSDK Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'reelSdkApi', required: true }],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName: 'Trigger On',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['job.succeeded'],
				options: [
					{
						name: 'Video Finished',
						value: 'job.succeeded',
						description: 'A job finished and its files are ready',
					},
					{
						name: 'Video Failed',
						value: 'job.failed',
						description: "A job failed. Failed jobs aren't charged.",
					},
				],
			},
			{
				displayName: 'Job Types',
				name: 'ops',
				type: 'multiOptions',
				default: [],
				options: JOB_TYPE_OPTIONS,
				description: 'The kinds of jobs to listen to. Leave empty for all.',
			},
			{
				displayName: 'Jobs From',
				name: 'scope',
				type: 'options',
				default: 'account',
				options: [
					{
						name: 'Whole Account',
						value: 'account',
						description: 'Jobs made with any API key or on reelsdk.com',
					},
					{
						name: 'This API Key',
						value: 'key',
						description: 'Only jobs made with the API key of this credential',
					},
				],
			},
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as SubscriptionState;
				const desired = desiredSubscription(this);
				const sameUrl = (await listSubscriptions(this)).filter((item) => item.url === desired.url);
				const current = sameUrl.find((item) => item.id === state.webhookId);

				if (current && state.webhookSecret && matches(current, desired)) {
					await deleteSubscriptions(
						this,
						sameUrl.filter((item) => item.id !== current.id),
					);
					return true;
				}

				// Anything else on this URL is outdated or its secret is lost, so we start clean
				await deleteSubscriptions(this, sameUrl);
				clearState(state);
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as SubscriptionState;
				const desired = desiredSubscription(this);
				if (!desired.url.startsWith('https://')) throw publicUrlError(this.getNode(), desired.url);

				let subscription: WebhookSubscription;
				try {
					const { body } = await apiRequest<WebhookSubscription | { webhook: WebhookSubscription }>(
						this,
						{
							method: 'POST',
							path: '/v1/webhooks',
							body: assignDefined(
								{
									url: desired.url,
									events: desired.events,
									scope: desired.scope,
									description: subscriptionDescription(this),
								},
								{ ops: desired.ops.length > 0 ? desired.ops : undefined },
							),
						},
					);
					subscription = unwrapSubscription(body);
				} catch (error) {
					if (isUrlRejection(error))
						throw publicUrlError(this.getNode(), desired.url, error.message);
					throw toNodeError(this.getNode(), error);
				}

				if (!subscription.id || !subscription.secret) {
					throw new NodeOperationError(
						this.getNode(),
						'ReelSDK made the webhook but sent no ID or secret',
						{
							description: 'Deactivate and activate the workflow to try again.',
						},
					);
				}
				state.webhookId = subscription.id;
				state.webhookSecret = subscription.secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const state = this.getWorkflowStaticData('node') as SubscriptionState;
				const url = this.getNodeWebhookUrl('default');

				const ids = new Set<string>(state.webhookId ? [state.webhookId] : []);
				try {
					for (const item of await listSubscriptions(this)) if (item.url === url) ids.add(item.id);
				} catch (error) {
					this.logger.warn(
						`ReelSDK webhooks couldn't be listed, deleting the known one only: ${(error as Error).message}`,
					);
				}

				try {
					for (const id of ids) await deleteSubscription(this, id);
				} catch (error) {
					this.logger.error(`ReelSDK webhook couldn't be deleted: ${(error as Error).message}`);
					return false;
				}
				clearState(state);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const state = this.getWorkflowStaticData('node') as SubscriptionState;
		const headers = this.getHeaderData() as Record<string, string | undefined>;
		const job = this.getBodyData() as unknown as ReelSdkJob;

		if (!state.webhookSecret) {
			this.logger.warn(
				'ReelSDK Trigger has no webhook secret. Deactivate and activate the workflow to make a new webhook.',
			);
		}
		const rawBody = (this.getRequestObject() as unknown as { rawBody?: Buffer }).rawBody;
		const signed = rawBody ?? Buffer.from(JSON.stringify(job));
		const verified =
			!!state.webhookSecret &&
			verifySignature(state.webhookSecret, headers['reelsdk-signature'], signed);
		if (!verified || !job?.id) {
			this.getResponseObject().status(401).json({ error: 'Signature check failed' });
			return { noWebhookResponse: true };
		}

		const event = headers['reelsdk-event'] || `job.${job.status}`;
		const events = this.getNodeParameter('events', []) as string[];
		const ops = this.getNodeParameter('ops', []) as string[];
		if (!events.includes(event) || (ops.length > 0 && !ops.includes(job.op))) {
			return { webhookResponse: { received: true } };
		}

		// ReelSDK resends when our answer got lost, so a production workflow skips what it already ran
		const deliveryKey = headers['idempotency-key'] || `${job.id}:${job.status}`;
		if (this.getMode() !== 'manual') {
			const recent = state.recentDeliveries ?? [];
			if (recent.includes(deliveryKey)) return { webhookResponse: { received: true } };
			state.recentDeliveries = [...recent, deliveryKey].slice(-MAX_REMEMBERED_DELIVERIES);
		}

		const simplify = this.getNodeParameter('simplify', true) as boolean;
		const json: IDataObject = { event, ...(simplify ? simplifiedOutput(job) : rawOutput(job)) };
		return { workflowData: [this.helpers.returnJsonArray([json])] };
	}
}

function desiredSubscription(context: IHookFunctions): DesiredSubscription {
	const events = (context.getNodeParameter('events', []) as string[]).filter((event) =>
		EVENTS.includes(event),
	);
	const ops = (context.getNodeParameter('ops', []) as string[]).filter((op) =>
		(JOB_OPS as readonly string[]).includes(op),
	);
	return {
		url: context.getNodeWebhookUrl('default') ?? '',
		events: events.length > 0 ? events : ['job.succeeded'],
		ops,
		scope: context.getNodeParameter('scope', 'account') as string,
	};
}

function matches(subscription: WebhookSubscription, desired: DesiredSubscription): boolean {
	return (
		subscription.url === desired.url &&
		(subscription.status ?? 'active') === 'active' &&
		(subscription.scope ?? 'account') === desired.scope &&
		sameSet(subscription.events ?? [], desired.events) &&
		sameSet(normalizeOps(subscription.ops), normalizeOps(desired.ops))
	);
}

function normalizeOps(ops: string[] | null | undefined): string[] {
	const list = ops ?? [];
	return list.length === 0 || JOB_OPS.every((op) => list.includes(op)) ? [] : list;
}

function sameSet(a: string[], b: string[]): boolean {
	return a.length === b.length && a.every((value) => b.includes(value));
}

async function listSubscriptions(context: ReelSdkContext): Promise<WebhookSubscription[]> {
	const { body } = await apiRequest<{ webhooks?: WebhookSubscription[] }>(context, {
		method: 'GET',
		path: '/v1/webhooks',
		resendable: true,
	}).catch((error: unknown) => {
		throw toNodeError(context.getNode(), error);
	});
	return body.webhooks ?? [];
}

async function deleteSubscriptions(
	context: IHookFunctions,
	subscriptions: WebhookSubscription[],
): Promise<void> {
	for (const subscription of subscriptions) await deleteSubscription(context, subscription.id);
}

async function deleteSubscription(context: IHookFunctions, id: string): Promise<void> {
	try {
		await apiRequest(context, {
			method: 'DELETE',
			path: `/v1/webhooks/${encodeURIComponent(id)}`,
			resendable: true,
		});
	} catch (error) {
		if (error instanceof ReelSdkApiError && error.statusCode === 404) return;
		throw toNodeError(context.getNode(), error);
	}
}

function unwrapSubscription(
	body: WebhookSubscription | { webhook: WebhookSubscription },
): WebhookSubscription {
	return (body as { webhook?: WebhookSubscription }).webhook ?? (body as WebhookSubscription);
}

function subscriptionDescription(context: IHookFunctions): string {
	const name = context.getWorkflow().name ?? '';
	return `n8n: ${name || 'workflow'}`.slice(0, MAX_DESCRIPTION_LENGTH);
}

function clearState(state: SubscriptionState): void {
	delete state.webhookId;
	delete state.webhookSecret;
	delete state.recentDeliveries;
}

function isUrlRejection(error: unknown): error is ReelSdkApiError {
	if (!(error instanceof ReelSdkApiError) || error.statusCode >= 500 || error.statusCode === 401)
		return false;
	const issues = error.body.error?.issues ?? [];
	return (
		issues.some((issue) => issue.path === 'url') || /\burl\b|https|public/i.test(error.message)
	);
}

function publicUrlError(node: INode, url: string, reason?: string): NodeOperationError {
	return new NodeOperationError(node, 'ReelSDK needs a public https address to send events to', {
		description: [
			`This n8n's webhook URL is ${url || 'not set'}.`,
			reason ? `ReelSDK said: ${reason}.` : '',
			'Run n8n on a public https address and set WEBHOOK_URL to it, or use n8n Cloud.',
		]
			.filter(Boolean)
			.join(' '),
	});
}
