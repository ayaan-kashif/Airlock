import { Queue } from '@forge/events';
import type { Job, TaintJob } from '../runtime';
import { parseAssignEvent, parseCommentEvent, parseItemEvent, parseLinkEvent } from './parse';

const scanQueue = new Queue({ key: 'scan-queue' });
const taintQueue = new Queue({ key: 'taint-queue' });
const push = (job: Job) => scanQueue.push({ body: job as any });

/** Triggers only parse the event and push a job, so they stay well under one second. */

export async function onItemEvent(event: any) {
  const job = parseItemEvent(event);
  if (job) await push(job);
}

export async function onCommentEvent(event: any) {
  for (const job of parseCommentEvent(event)) await push(job);
}

export async function onAssignEvent(event: any) {
  const job = parseAssignEvent(event);
  if (job) await push(job);
}

export async function onLinkEvent(event: any) {
  const ids = parseLinkEvent(event);
  if (ids.length) await taintQueue.push({ body: { linkIds: ids } as TaintJob as any });
}
