import api from '@forge/api';
import type { Deps } from './scanner';
import type { Issue } from './jira';
import type { TrustLabel } from '../detector';

export type NeighbourKind = 'workItem' | 'pullRequest' | 'commit' | 'branch' | 'build' | 'deployment' | 'design' | 'repository' | 'comment' | 'other';
export interface Neighbour {
  kind: NeighbourKind;
  id: string;
  title: string;
  key?: string;
  relation: string;
  /** Airlock label, only for work items Airlock has scanned. */
  label?: TrustLabel | 'unscanned';
  tainted?: boolean;
  source: 'graph' | 'jira-link';
}
export type GraphStatus = 'ok' | 'scopes-missing' | 'unavailable' | 'error';
export interface BlastRadius {
  itemKey: string;
  status: GraphStatus;
  neighbours: Neighbour[];
  commentCount: number;
  errors: string[];
}

export type GraphRequester = (query: string, variables: Record<string, unknown>) => Promise<{ status: number; json(): Promise<any> }>;

export const issueAri = (cloudId: string, issueId: string) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
const issueIdFromAri = (ari: string) => ari.match(/:issue\/(\d+)/)?.[1];

const Q_HIERARCHY = `query airlock_hierarchy($id: ID!) {
  jiraWorkItemHierarchy(id: $id, kinds: [PARENT, CHILD, BLOCKS, BLOCKED_BY, LINKED], first: 25) {
    edges { node { __typename ... on JiraWorkItem { id title } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_PRS = `query airlock_prs($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges { node { __typename ... on ExternalPullRequest { id title containerId } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_DEV = `query airlock_dev($id: ID!) {
  jiraWorkItemDevelopmentArtifacts(id: $id, first: 25) {
    edges { node { __typename ... on ExternalPullRequest { id title containerId } ... on ExternalRepository { id name } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const Q_COMMENTS = `query airlock_comments($id: ID!) {
  jiraWorkItemComments(id: $id, first: 25) {
    edges { node { __typename ... on JiraWorkItemComment { id createdAt } } }
  }
}`;

const KIND: Record<string, NeighbourKind> = {
  JiraWorkItem: 'workItem', ExternalPullRequest: 'pullRequest', ExternalCommit: 'commit', ExternalBranch: 'branch',
  ExternalBuild: 'build', ExternalDeployment: 'deployment', ExternalDesign: 'design', ExternalRepository: 'repository', JiraWorkItemComment: 'comment',
};

/** Server-side requester that runs as the viewing user (graph calls never run as the app). */
export const userGraphRequester: GraphRequester = async (query, variables) => {
  const res = await (api.asUser() as any).requestTeamworkGraph(query, variables);
  return res;
};

async function run(req: GraphRequester, query: string, ari: string): Promise<{ nodes: any[]; error?: string }> {
  try {
    const res = await req(query, { id: ari });
    if (res.status === 401 || res.status === 403) return { nodes: [], error: `forbidden (${res.status})` };
    const body = await res.json();
    if (body?.errors?.length) return { nodes: [], error: String(body.errors[0]?.message ?? 'graph error').slice(0, 160) };
    const data = body?.data ?? {};
    const field = Object.values(data)[0] as any;
    return { nodes: (field?.edges ?? []).map((e: any) => e.node).filter(Boolean) };
  } catch (e) {
    return { nodes: [], error: String((e as Error).message ?? e).slice(0, 160) };
  }
}

export async function blastRadius(deps: Deps, issue: Issue, cloudId: string | undefined, req: GraphRequester = userGraphRequester): Promise<BlastRadius> {
  const out: BlastRadius = { itemKey: issue.key, status: 'ok', neighbours: [], commentCount: 0, errors: [] };
  const seen = new Set<string>();

  // Jira issue links always work (read as the app), so the panel is useful even without graph scopes.
  for (const l of issue.links) {
    seen.add(l.key);
    out.neighbours.push({ kind: 'workItem', id: l.key, key: l.key, title: l.key, relation: l.linkType, source: 'jira-link' });
  }

  if (!cloudId) {
    out.status = 'unavailable';
  } else {
    const ari = issueAri(cloudId, issue.id);
    const [h, pr, dev, cm] = await Promise.all([run(req, Q_HIERARCHY, ari), run(req, Q_PRS, ari), run(req, Q_DEV, ari), run(req, Q_COMMENTS, ari)]);
    const errs = [h, pr, dev, cm].map((r) => r.error).filter(Boolean) as string[];
    out.errors = errs;
    if (errs.length === 4) out.status = errs.some((e) => /forbidden|scope|permission|not authori/i.test(e)) ? 'scopes-missing' : 'error';
    const add = (nodes: any[], relation: string) => {
      for (const n of nodes) {
        const kind = KIND[n.__typename] ?? 'other';
        if (kind === 'comment') {
          out.commentCount++;
          continue;
        }
        const id = String(n.id ?? '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const issueId = kind === 'workItem' ? issueIdFromAri(id) : undefined;
        out.neighbours.push({ kind, id, key: issueId, title: String(n.title ?? n.name ?? n.__typename ?? 'item').slice(0, 120), relation, source: 'graph' });
      }
    };
    add(h.nodes, 'hierarchy');
    add(pr.nodes, 'pull request');
    add(dev.nodes, 'development');
    add(cm.nodes, 'comment');
  }

  // Resolve graph work items to Jira keys and attach Airlock labels.
  for (const n of out.neighbours) {
    if (n.kind !== 'workItem') continue;
    try {
      if (!n.key || n.source === 'graph') {
        const resolved = await deps.jira.getIssue(n.source === 'graph' && n.key ? n.key : n.id);
        n.key = resolved.key;
        if (n.source === 'graph') n.title = resolved.summary.slice(0, 120);
      }
      const rec = await deps.store.getTrust(n.key!);
      n.label = rec?.label ?? 'unscanned';
      n.tainted = !!rec?.taintSources.length;
    } catch {
      n.label = 'unscanned';
    }
  }
  // Graph and Jira-link duplicates (same key): keep the first.
  const keys = new Set<string>();
  out.neighbours = out.neighbours.filter((n) => {
    if (n.kind !== 'workItem' || !n.key) return true;
    if (keys.has(n.key) || n.key === issue.key) return false;
    keys.add(n.key);
    return true;
  });
  return out;
}
