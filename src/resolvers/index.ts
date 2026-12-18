import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { defang } from '../detector';
import { blastRadius } from '../lib/graph';
import { markNotThreat, undoAction, UNDOABLE, overview, quarantine, rescan, savePolicy, SETTINGS_RULES } from '../lib/admin';
import { getDemo, removeDemo, runDemo } from '../lib/demo';
import { scanItem } from '../lib/scanner';
import { runTaint } from '../lib/taint';
import { getPolicy } from '../lib/store';
import type { TrustRecord } from '../lib/model';
import { isItemKey, makeDeps } from '../runtime';
import { selfTest } from '../lib/selftest';

const resolver = new Resolver();

async function viewerIsAdmin(): Promise<boolean> {
  try {
    const r = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    const d: any = await r.json();
    return !!d?.permissions?.ADMINISTER?.havePermission;
  } catch {
    return false;
  }
}
async function requireAdmin() {
  if (!(await viewerIsAdmin())) throw new Error('This action needs Jira administrator permission.');
}
async function requireView(key: unknown) {
  if (!isItemKey(key)) throw new Error('Not a valid work item key.');
  if (!(await makeDeps().jira.canView(key))) throw new Error('You do not have access to this item.');
  return key;
}
const keyFromReq = (req: any) => req?.payload?.itemKey ?? req?.context?.extension?.issue?.key;

function viewModel(rec: TrustRecord | undefined, findings: any[], sourceLabels: Record<string, string>, admin: boolean) {
  if (!rec || (!rec.scannedAt && !rec.scanFailed)) return { state: 'not-scanned' as const, isAdmin: admin };
  return {
    state: rec.scanFailed && !rec.scannedAt ? ('error' as const) : ('scanned' as const),
    isAdmin: admin,
    label: rec.label,
    score: Math.max(rec.score, ...Object.values(rec.commentScores)),
    scannedAt: rec.scannedAt,
    provenance: rec.provenance,
    tainted: rec.taintSources.length > 0,
    taint: rec.taintSources.map((t) => ({ sourceKey: t.sourceKey, sourceLabel: sourceLabels[t.sourceKey] ?? 'suspicious', linkType: t.linkType, hops: t.hops })),
    // Excerpts are shown as plain text and defanged so nobody clicks a link by accident.
    findings: findings
      .filter((f) => f.weight > 0 && f.status !== 'not_a_threat')
      .map((f) => ({ id: f.id, ruleId: f.ruleId, name: f.name, reason: f.reason, severity: f.severity, excerpt: defang(f.excerpt), origin: f.origin, source: f.source })),
  };
}

async function panelState(key: string) {
  const deps = makeDeps();
  const [rec, findings, admin] = await Promise.all([deps.store.getTrust(key), deps.store.listFindings({ itemKey: key, limit: 100 }), viewerIsAdmin()]);
  const labels: Record<string, string> = {};
  for (const t of rec?.taintSources ?? []) labels[t.sourceKey] = (await deps.store.getTrust(t.sourceKey))?.label ?? 'suspicious';
  return viewModel(rec, findings, labels, admin);
}

resolver.define('trust.get', async (req: any) => panelState(await requireView(keyFromReq(req))));

resolver.define('trust.rescan', async (req: any) => {
  const key = await requireView(keyFromReq(req));
  const deps = makeDeps();
  try {
    await rescan(deps, key);
  } catch (e) {
    return { ...(await panelState(key)), error: 'Airlock could not scan this item.' };
  }
  return panelState(key);
});

resolver.define('trust.quarantine', async (req: any) => {
  const key = await requireView(keyFromReq(req));
  await quarantine(makeDeps(), key, req?.context?.accountId ?? 'user');
  return panelState(key);
});

resolver.define('trust.notThreat', async (req: any) => {
  await requireAdmin();
  const key = await requireView(keyFromReq(req));
  await markNotThreat(makeDeps(), key, req?.context?.accountId ?? 'admin');
  return panelState(key);
});

resolver.define('blast.get', async (req: any) => {
  const key = await requireView(keyFromReq(req));
  const deps = makeDeps();
  const issue = await deps.jira.getIssue(key);
  return blastRadius(deps, issue, req?.context?.cloudId);
});

// ------------------------------------------------------------ admin console
resolver.define('admin.overview', async () => {
  await requireAdmin();
  return overview(makeDeps());
});

resolver.define('admin.feed', async (req: any) => {
  await requireAdmin();
  const { project, label, rule, status } = req?.payload ?? {};
  const deps = makeDeps();
  const fs = await deps.store.listFindings({ projectKey: project || undefined, limit: 300 });
  const labels = new Map<string, string>();
  const rows = [];
  for (const f of fs) {
    if (f.ruleId === 'SCAN-ERROR' ? false : f.weight === 0 && f.origin === 'scan') continue;
    if (rule && f.ruleId !== rule) continue;
    if (status && f.status !== status) continue;
    if (!labels.has(f.itemKey)) labels.set(f.itemKey, (await deps.store.getTrust(f.itemKey))?.label ?? 'unscanned');
    const l = labels.get(f.itemKey)!;
    if (label && l !== label) continue;
    rows.push({ id: f.id, time: f.createdAt, itemKey: f.itemKey, projectKey: f.projectKey, label: l, ruleId: f.ruleId, name: f.name, origin: f.origin, status: f.status, excerpt: defang(f.excerpt), reason: f.reason });
  }
  const actions = (await deps.store.listActions(project || undefined, 50)).map((a) => ({ id: a.id, time: a.createdAt, itemKey: a.itemKey, kind: a.kind, undoable: (UNDOABLE as readonly string[]).includes(a.kind), actor: a.actor, before: JSON.stringify(a.before), after: JSON.stringify(a.after) }));
  for (const a of actions as any[]) if (a.undoable) a.undone = Boolean(await deps.store.getKV(`undone:${a.id}`));
  return { rows: rows.slice(0, 100), actions };
});

resolver.define('admin.action.undo', async (req: any) => {
  await requireAdmin();
  const id = String(req?.payload?.id ?? '');
  if (!id) throw new Error('Bad request.');
  return undoAction(makeDeps(), id, String(req?.context?.accountId ?? 'admin'));
});

resolver.define('admin.finding.review', async (req: any) => {
  await requireAdmin();
  const { id, itemKey, status } = req.payload ?? {};
  if (!isItemKey(itemKey) || !['open', 'not_a_threat', 'resolved'].includes(status)) throw new Error('Bad request.');
  const deps = makeDeps();
  await deps.store.setFindingStatus(String(id), itemKey, status);
  await scanItem(deps, itemKey, { force: true });
  await runTaint(deps, itemKey);
  return { ok: true };
});

resolver.define('admin.policy.get', async (req: any) => {
  await requireAdmin();
  const scope = req?.payload?.scope;
  return getPolicy(makeDeps().store, scope && scope !== 'global' ? scope : undefined);
});
resolver.define('admin.policy.set', async (req: any) => {
  await requireAdmin();
  const { scope = 'global', patch = {} } = req.payload ?? {};
  if (scope !== 'global' && !/^[A-Z][A-Z0-9_]{1,19}$/.test(scope)) throw new Error('Bad project key.');
  return savePolicy(makeDeps().store, scope, patch);
});
resolver.define('admin.rules', async () => {
  await requireAdmin();
  const p = await getPolicy(makeDeps().store);
  return SETTINGS_RULES.map((r) => ({ ...r, enabled: !p.disabledRules.includes(r.id) }));
});
resolver.define('admin.rule.toggle', async (req: any) => {
  await requireAdmin();
  const { ruleId, enabled } = req.payload ?? {};
  if (!SETTINGS_RULES.some((r) => r.id === ruleId)) throw new Error('Unknown rule.');
  const deps = makeDeps();
  const p = await getPolicy(deps.store);
  const set = new Set(p.disabledRules);
  enabled ? set.delete(ruleId) : set.add(ruleId);
  await savePolicy(deps.store, 'global', { disabledRules: [...set] });
  return { ok: true };
});

resolver.define('admin.projects', async () => {
  await requireAdmin();
  const all = await makeDeps().jira.listProjects();
  return { service: all.filter((p) => p.typeKey === 'service_desk'), software: all.filter((p) => p.typeKey === 'software') };
});
resolver.define('admin.demo.get', async () => {
  await requireAdmin();
  return (await getDemo(makeDeps())) ?? null;
});
resolver.define('admin.demo.run', async (req: any) => {
  await requireAdmin();
  const { serviceProject, softwareProject } = req.payload ?? {};
  const re = /^[A-Z][A-Z0-9_]{1,19}$/;
  if (!re.test(serviceProject) || !re.test(softwareProject)) throw new Error('Pick one service project and one software project.');
  return runDemo(makeDeps(), { serviceProject, softwareProject });
});
resolver.define('admin.demo.remove', async () => {
  await requireAdmin();
  return removeDemo(makeDeps());
});

resolver.define('admin.setup', async (req: any) => {
  await requireAdmin();
  const deps = makeDeps();
  const ack = (await deps.store.getKV<{ mcp?: boolean; sentinel?: boolean }>('setup:ack')) ?? {};
  // Probe the Teamwork Graph with a tiny query: a missing scope gives an error or an empty answer.
  let graph: 'ok' | 'missing' | 'unknown' = 'unknown';
  try {
    const demo = await getDemo(deps);
    const key = demo?.bugKey;
    if (key && req?.context?.cloudId) {
      const issue = await deps.jira.getIssue(key);
      const b = await blastRadius(deps, issue, req.context.cloudId);
      graph = b.status === 'ok' ? 'ok' : b.status === 'scopes-missing' ? 'missing' : 'unknown';
    }
  } catch {
    graph = 'unknown';
  }
  return { graph, mcpAck: !!ack.mcp, sentinelAck: !!ack.sentinel };
});
resolver.define('admin.selftest', async () => {
  await requireAdmin();
  return selfTest();
});

resolver.define('admin.setup.ack', async (req: any) => {
  await requireAdmin();
  const { item, value } = req.payload ?? {};
  if (item !== 'mcp' && item !== 'sentinel') throw new Error('Unknown item.');
  const deps = makeDeps();
  const cur = (await deps.store.getKV<Record<string, boolean>>('setup:ack')) ?? {};
  await deps.store.setKV('setup:ack', { ...cur, [item]: !!value });
  return { ok: true };
});

export const handler = resolver.getDefinitions();
