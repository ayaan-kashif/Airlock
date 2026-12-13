import type { Store } from './store';

export const SCANS_PER_MINUTE = 120;

/**
 * Per-project scan flood cap. Returns true when the project is over its budget for the current minute; the caller
 * should retry the job a little later (items are delayed, never dropped), so a flood of portal tickets cannot exhaust the queue.
 */
export async function overBudget(store: Store, projectKey: string, now: number, limit = SCANS_PER_MINUTE): Promise<boolean> {
  const minute = Math.floor(now / 60_000);
  const key = `rate:${projectKey}:${minute}`;
  const n = ((await store.getKV<number>(key)) ?? 0) + 1;
  await store.setKV(key, n);
  if (n === 1) await store.delKV(`rate:${projectKey}:${minute - 5}`).catch(() => {});
  return n > limit;
}
