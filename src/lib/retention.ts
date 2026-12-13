import type { Deps } from './scanner';

export const RETENTION_DAYS = 90;

/** Deletes findings and audit records older than 90 days. Scheduled daily. */
export async function purgeOld(deps: Deps, days = RETENTION_DAYS): Promise<{ findings: number; actions: number }> {
  const cutoff = deps.now() - days * 86_400_000;
  return deps.store.purgeOlderThan(cutoff, 500);
}
