import { Queue } from '@forge/events';
import { isItemKey, type Job, type TaintJob } from '../runtime';

const scanQueue = new Queue({ key: 'scan-queue' });
const taintQueue = new Queue({ key: 'taint-queue' });
const push = (job: Job) => scanQueue.push({ body: job as any });

/** Triggers only push a job and return, so they stay well under one second. */

export async function onItemEvent(event: any) {
  const key = event?.issue?.key;
  if (!isItemKey(key)) return;
  const items: Array<{ field?: string }> = event?.changelog?.items ?? [];
  // An update that touches neither summary nor description cannot change the label. Created events always scan.
  if (event?.eventType?.endsWith?.('issue_updated') && items.length && !items.some((i) => i.field === 'summary' || i.field === 'description')) return;
  await push({ kind: 'scan', itemKey: key });
}

export async function onCommentEvent(event: any) {
  const key = event?.issue?.key;
  const commentId = event?.comment?.id;
  if (!isItemKey(key) || !commentId) return;
  await push({ kind: 'egress', itemKey: key, commentId: String(commentId) });
  await push({ kind: 'scan', itemKey: key, commentId: String(commentId) });
}

export async function onAssignEvent(event: any) {
  const key = event?.issue?.key;
  if (!isItemKey(key)) return;
  const assigneeId = event?.assignee?.accountId ?? event?.issue?.fields?.assignee?.accountId;
  if (!assigneeId) return;
  await push({ kind: 'gate', itemKey: key, assigneeId, actorId: event?.atlassianId });
}

export async function onLinkEvent(event: any) {
  const l = event?.issueLink;
  const ids = [l?.sourceIssueId, l?.destinationIssueId].filter(Boolean).map(String);
  if (!ids.length) return;
  await taintQueue.push({ body: { linkIds: ids } as TaintJob as any });
}
