import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAssignEvent, parseCommentEvent, parseItemEvent, parseLinkEvent } from '../src/triggers/parse';

test('created issue always scans; invalid keys are ignored', () => {
  assert.deepEqual(parseItemEvent({ eventType: 'avi:jira:created:issue', issue: { key: 'SUP-1' } }), { kind: 'scan', itemKey: 'SUP-1' });
  assert.equal(parseItemEvent({ issue: { key: 'not a key; drop' } }), null);
});

test('updated issue scans only when summary or description changed', () => {
  const base = { eventType: 'avi:jira:updated:issue', issue: { key: 'SUP-1' } };
  assert.equal(parseItemEvent({ ...base, changelog: { items: [{ field: 'labels' }] } }), null);
  assert.ok(parseItemEvent({ ...base, changelog: { items: [{ field: 'description' }] } }));
  assert.ok(parseItemEvent({ ...base, changelog: { items: [{ fieldId: 'summary' }] } }));
  assert.ok(parseItemEvent({ ...base })); // no changelog: scan (idempotent by hash)
});

test('comment event produces an egress job and a scan job', () => {
  const jobs = parseCommentEvent({ issue: { key: 'SUP-2' }, comment: { id: 10042 } });
  assert.deepEqual(jobs.map((j) => j.kind), ['egress', 'scan']);
  assert.deepEqual(parseCommentEvent({ issue: { key: 'SUP-2' } }), []);
});

test('assign event: new assignee from changelog.to, actor from atlassianId', () => {
  const j = parseAssignEvent({ issue: { key: 'DEV-3' }, changelog: { to: 'acc-agent', from: 'acc-dev' }, atlassianId: 'acc-actor' });
  assert.deepEqual(j, { kind: 'gate', itemKey: 'DEV-3', assigneeId: 'acc-agent', actorId: 'acc-actor' });
  // items-style changelog and the legacy shape
  assert.equal((parseAssignEvent({ issue: { key: 'DEV-3' }, changelog: { items: [{ field: 'assignee', to: 'x1' }] } }) as any).assigneeId, 'x1');
  assert.equal((parseAssignEvent({ issue: { key: 'DEV-3' }, assignee: { accountId: 'x2' } }) as any).assigneeId, 'x2');
  // unassigned -> no job
  assert.equal(parseAssignEvent({ issue: { key: 'DEV-3' }, changelog: { to: null, from: 'a' } }), null);
});

test('link events carry issue ids at the top level', () => {
  assert.deepEqual(parseLinkEvent({ id: 5, sourceIssueId: 10001, destinationIssueId: '10002' }), ['10001', '10002']);
  assert.deepEqual(parseLinkEvent({ issueLink: { sourceIssueId: 1, destinationIssueId: 2 } }), ['1', '2']);
  assert.deepEqual(parseLinkEvent({}), []);
});
