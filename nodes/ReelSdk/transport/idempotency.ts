import { createHash, randomUUID } from 'crypto';
import type { IExecuteFunctions } from 'n8n-workflow';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const READABLE_PART_LENGTH = 60;
const HASH_LENGTH = 32;

export const sha256 = (value: string | Buffer): string =>
	createHash('sha256').update(value).digest('hex');

export function keyFromUniqueId(op: string, uniqueId: string): string {
	const raw = `${op}-${uniqueId}`;
	const plain = `n8n-${raw}`;
	if (IDEMPOTENCY_KEY.test(plain)) return plain;

	// Anything that doesn't fit keeps a readable start and a hash of the whole value
	const readable = raw.replace(/[^A-Za-z0-9_.:-]+/g, '_').slice(0, READABLE_PART_LENGTH);
	return `n8n-${readable}-${sha256(raw).slice(0, HASH_LENGTH)}`;
}

export function automaticKey(context: IExecuteFunctions, op: string, itemIndex: number): string {
	const executionId = context.getExecutionId();
	if (!executionId) return `n8n-${op}-${randomUUID()}`;

	// The same execution, node run and item means n8n is retrying this step, which must not pay twice
	const node = context.getNode();
	const runIndex = context.getWorkflowDataProxy(itemIndex).$runIndex;
	const seed = [
		context.getWorkflow().id ?? '',
		executionId,
		node.id ?? node.name,
		runIndex,
		itemIndex,
		op,
	];
	return `n8n-${op}-auto-${sha256(seed.join('|')).slice(0, 40)}`;
}

export function uploadKey(fileName: string, content: Buffer): string {
	return `n8n-upload-${sha256(`${fileName}|${sha256(content)}`).slice(0, 40)}`;
}
