import { InvocationError, InvocationErrorCode, Queue } from '@forge/events';
import { makeDeps, type Job, type TaintJob } from '../runtime';
import { agentGate, egressGuard } from '../lib/gates';
import { markScanFailed, scanItem } from '../lib/scanner';
import { affectedSources, runTaint } from '../lib/taint';
import { overBudget } from '../lib/rate';
import { purgeOld } from '../lib/retention';

const taintQueue = new Queue({ key: 'taint-queue' });
const MAX_ATTEMPTS = 3;

const bodyOf = <T>(event: any): T => (event?.body ?? event?.payload ?? event) as T;

function retryFor(e: any, attempt: number) {
  if (attempt >= MAX_ATTEMPTS) return undefined;
  const rate = e?.status === 429;
  const retryAfter = Math.min(300, Number(e?.retryAfter) || 5 * 2 ** attempt);
  return new InvocationError({
    retryAfter,
    retryReason: rate ? InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED : InvocationErrorCode.FUNCTION_RETRY_REQUEST,
    retryData: { attempt: attempt + 1 },
  });
}

export async function scanWorker(event: any, context?: any) {
  const job = bodyOf<Job>(event);
  const attempt = Number(job.attempt ?? context?.retryContext?.retryData?.attempt ?? event?.retryContext?.retryData?.attempt ?? 0);
  const deps = makeDeps();
  try {
    // Flood cap: if a project is over its per-minute budget, retry shortly instead of exhausting the queue.
    if (job.kind === 'scan' && (await overBudget(deps.store, job.itemKey.split('-')[0], deps.now()))) {
      return new InvocationError({ retryAfter: 30, retryReason: InvocationErrorCode.FUNCTION_PLATFORM_RATE_LIMITED, retryData: { attempt } });
    }
    if (job.kind === 'scan') {
      const out = await scanItem(deps, job.itemKey, { commentId: job.commentId, force: job.force });
      // Re-run taint when the item is (or was) a source, so labels spread or clear.
      if (!out.skipped && (out.record.label === 'suspicious' || out.record.label === 'quarantined' || out.wasRisky)) {
        await taintQueue.push({ body: { sourceKey: job.itemKey } as any });
      }
    } else if (job.kind === 'egress') {
      await egressGuard(deps, { itemKey: job.itemKey, commentId: job.commentId });
    } else if (job.kind === 'gate') {
      await agentGate(deps, { itemKey: job.itemKey, assigneeId: job.assigneeId, actorId: job.actorId });
    }
  } catch (e: any) {
    deps.log('scan worker error', job.kind, job.itemKey, String(e?.message ?? e));
    const retry = retryFor(e, attempt);
    if (retry) return retry;
    // Out of retries: the item shows "Not scanned" and the gate treats customer-written items as External.
    if (job.kind === 'scan') await markScanFailed(deps, job.itemKey, job.itemKey.split('-')[0], e).catch(() => {});
  }
}

export async function taintWorker(event: any, context?: any) {
  const job = bodyOf<TaintJob>(event);
  const attempt = Number(job.attempt ?? context?.retryContext?.retryData?.attempt ?? event?.retryContext?.retryData?.attempt ?? 0);
  const deps = makeDeps();
  try {
    let sources: string[] = [];
    if (job.sourceKey) sources = [job.sourceKey];
    else if (job.linkIds?.length) {
      const keys: string[] = [];
      for (const id of job.linkIds) {
        try {
          keys.push((await deps.jira.getIssue(id)).key);
        } catch {
          /* deleted or no access */
        }
      }
      sources = await affectedSources(deps, keys);
    }
    for (const s of sources) await runTaint(deps, s);
  } catch (e: any) {
    deps.log('taint worker error', String(e?.message ?? e));
    const retry = retryFor(e, attempt);
    if (retry) return retry;
  }
}

/** Scheduled daily: drop findings and audit records older than 90 days. */
export async function retention() {
  const deps = makeDeps();
  const out = await purgeOld(deps);
  deps.log("retention purge", JSON.stringify(out));
}
