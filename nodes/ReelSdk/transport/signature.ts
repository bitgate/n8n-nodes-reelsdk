import { createHmac, timingSafeEqual } from 'crypto';

export const SIGNATURE_TOLERANCE_S = 300;

export function signPayload(secret: string, body: string | Buffer, timestamp: number): string {
	const signed = Buffer.concat([
		Buffer.from(`${timestamp}.`),
		Buffer.isBuffer(body) ? body : Buffer.from(body),
	]);
	return `t=${timestamp},v1=${createHmac('sha256', secret).update(signed).digest('hex')}`;
}

export function verifySignature(
	secret: string,
	header: string | undefined,
	body: string | Buffer,
	nowS = Math.floor(Date.now() / 1000),
): boolean {
	if (!header) return false;

	let timestamp: number | undefined;
	const candidates: string[] = [];
	for (const part of header.split(',')) {
		const [key, value] = part.trim().split('=', 2);
		if (key === 't' && /^\d+$/.test(value ?? '')) timestamp = Number(value);
		if (key === 'v1' && value) candidates.push(value);
	}
	if (timestamp === undefined || candidates.length === 0) return false;
	if (Math.abs(nowS - timestamp) > SIGNATURE_TOLERANCE_S) return false;

	const expected = Buffer.from(signPayload(secret, body, timestamp).split('v1=')[1], 'hex');
	return candidates.some((candidate) => {
		const given = Buffer.from(candidate, 'hex');
		return given.length === expected.length && timingSafeEqual(given, expected);
	});
}
