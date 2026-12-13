import { isItemKey, type Job } from '../runtime';

/** Pure parsing of Forge Jira event payloads (documented shapes, Dec 2026), kept separate so it can be unit tested. */

type Ev = Record<string, any>;
const changeItems = (e: Ev): Array<Record<string, any>> => (Array.isArray(e?.changelog?.items) ? e.changelog.items : []);
const fieldName = (i: Record<string, any>): string => String(i?.field ?? i?.fieldId ?? '');

/** created: always scan. updated: skip when the changelog proves neither summary nor description changed. */
export function parseItemEvent(e: Ev): Job | null {
  const key = e?.issue?.key;
  if (!isItemKey(key)) return null;
  const items = changeItems(e);
  if (e?.eventType === 'avi:jira:updated:issue' && items.length) {
    const touches = items.some((i) => ['summary', 'description'].includes(fieldName(i)));
    if (!touches) return null;
  }
  return { kind: 'scan', itemKey: key };
}

export function parseCommentEvent(e: Ev): Job[] {
  const key = e?.issue?.key;
  const id = e?.comment?.id;
  if (!isItemKey(key) || !id) return [];
  return [
    { kind: 'egress', itemKey: key, commentId: String(id) },
    { kind: 'scan', itemKey: key, commentId: String(id) },
  ];
}

/** The new assignee is `changelog.to` (an account id); the actor is the top-level `atlassianId`. */
export function parseAssignEvent(e: Ev): Job | null {
  const key = e?.issue?.key;
  if (!isItemKey(key)) return null;
  const fromItems = changeItems(e).find((i) => fieldName(i) === 'assignee')?.to;
  const assigneeId = e?.changelog?.to ?? fromItems ?? e?.assignee?.accountId ?? e?.issue?.fields?.assignee?.accountId;
  if (!assigneeId || typeof assigneeId !== 'string') return null;
  return { kind: 'gate', itemKey: key, assigneeId, actorId: typeof e?.atlassianId === 'string' ? e.atlassianId : undefined };
}

/** Link events carry issue IDs (not keys) at the top level. */
export function parseLinkEvent(e: Ev): string[] {
  const l = e?.issueLink ?? e;
  return [l?.sourceIssueId, l?.destinationIssueId].filter((x) => x !== undefined && x !== null && x !== '').map(String);
}
