import { vi } from 'vitest';

// Retries and polls wait through n8n's sleep, which we skip in tests
vi.mock('n8n-workflow', async (importOriginal) => {
	const actual = await importOriginal<typeof import('n8n-workflow')>();
	return { ...actual, sleep: vi.fn(async () => undefined) };
});
