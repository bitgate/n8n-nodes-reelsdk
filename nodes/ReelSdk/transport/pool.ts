export async function forEachConcurrently(
	count: number,
	concurrency: number,
	task: (index: number) => Promise<void>,
): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < count) {
			const index = next++;
			await task(index);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, count) }, worker));
}

export async function mapConcurrently<T, R>(
	values: T[],
	concurrency: number,
	map: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(values.length);
	await forEachConcurrently(values.length, concurrency, async (index) => {
		results[index] = await map(values[index], index);
	});
	return results;
}

export function linkedAbortController(parent?: AbortSignal): AbortController {
	const controller = new AbortController();
	if (parent?.aborted) controller.abort();
	parent?.addEventListener('abort', () => controller.abort(), { once: true });
	return controller;
}
