import api, { route } from '@forge/api';
import type { AdfNode, Provenance } from '../detector';

export interface JiraUser {
  accountId: string;
  accountType?: string; // atlassian | app | customer
  displayName?: string;
  appType?: string;
}
export interface IssueLinkRef {
  key: string;
  linkType: string; // e.g. "relates to", "is blocked by", "parent", "subtask"
  direction: 'inward' | 'outward' | 'parent' | 'child';
}
export interface Issue {
  key: string;
  id: string;
  projectKey: string;
  projectTypeKey?: string; // service_desk | software | business
  issueType?: string;
  summary: string;
  description: AdfNode | string | null;
  reporter?: JiraUser;
  creator?: JiraUser;
  assignee?: JiraUser | null;
  labels: string[];
  links: IssueLinkRef[];
  updated?: string;
}
export interface JiraComment {
  id: string;
  authorAccountId?: string;
  authorAccountType?: string;
  body: AdfNode | string | null;
  /** true when the comment is internal (JSM `sd.public.comment` internal flag or Jira visibility). */
  internal: boolean;
  created?: string;
}
export interface AssigneeChange {
  fromAccountId: string | null;
  toAccountId: string | null;
  authorAccountId?: string;
  created?: string;
}

/** The slice of Jira Airlock needs. A Forge implementation and a fake for tests share this. */
export interface JiraApi {
  getIssue(key: string): Promise<Issue>;
  getComment(issueKey: string, commentId: string): Promise<JiraComment>;
  listComments(issueKey: string, max?: number): Promise<JiraComment[]>;
  addInternalComment(issueKey: string, paragraphs: string[], mentionAccountIds?: string[]): Promise<string>;
  setIssueProperty(key: string, prop: string, value: unknown): Promise<void>;
  getIssueProperty<T>(key: string, prop: string): Promise<T | undefined>;
  deleteIssueProperty(key: string, prop: string): Promise<void>;
  updateLabels(key: string, add: string[], remove: string[]): Promise<void>;
  getUser(accountId: string): Promise<JiraUser>;
  lastAssigneeChange(key: string): Promise<AssigneeChange | undefined>;
  assign(key: string, accountId: string | null): Promise<void>;
  getProjectLead(projectKey: string): Promise<JiraUser | undefined>;
  setCommentInternal(issueKey: string, commentId: string): Promise<void>;
  setCommentPublic(issueKey: string, commentId: string): Promise<void>;
  deleteComment(issueKey: string, commentId: string): Promise<void>;
  createIssue(args: { projectKey: string; issueType: string; summary: string; description: AdfNode }): Promise<string>;
  linkIssues(inwardKey: string, outwardKey: string, linkType?: string): Promise<void>;
  deleteIssue(key: string): Promise<void>;
  searchByLabel(label: string, max?: number): Promise<string[]>;
  listProjects(): Promise<Array<{ key: string; name: string; typeKey: string }>>;
  listIssueTypes(projectKey: string): Promise<Array<{ id: string; name: string; subtask: boolean }>>;
  canView(key: string): Promise<boolean>;
}

export function provenanceOf(user: JiraUser | undefined, demoExternal = false): Provenance {
  if (demoExternal) return 'customer';
  switch (user?.accountType) {
    case 'customer':
      return 'customer';
    case 'app':
      return 'app';
    default:
      return 'internal';
  }
}

export const adfDoc = (paragraphs: string[], mentions: string[] = []): AdfNode => ({
  type: 'doc',
  // @ts-expect-error ADF requires a version field that AdfNode does not model
  version: 1,
  content: [
    ...paragraphs.map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })),
    ...(mentions.length
      ? [
          {
            type: 'paragraph',
            content: mentions.flatMap((id) => [{ type: 'mention', attrs: { id, text: '@reviewer' } }, { type: 'text', text: ' ' }]),
          },
        ]
      : []),
  ],
});

// ---------------------------------------------------------------------------------------
interface Res { status: number; ok: boolean; text(): Promise<string>; headers: { get(n: string): string | null } }
async function j<T>(res: Res, what: string, okEmpty = false): Promise<T> {
  if (res.status === 204 || (okEmpty && res.status === 404)) return undefined as T;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const e = new Error(`Jira ${what} failed: ${res.status} ${body.slice(0, 200)}`);
    (e as any).status = res.status;
    (e as any).retryAfter = res.headers.get('retry-after');
    throw e;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const mapUser = (u: any): JiraUser | undefined =>
  u ? { accountId: u.accountId, accountType: u.accountType, displayName: u.displayName, appType: u.appType } : undefined;

export class ForgeJira implements JiraApi {
  private asApp = () => api.asApp();

  async getIssue(key: string): Promise<Issue> {
    const r = await this.asApp().requestJira(
      route`/rest/api/3/issue/${key}?fields=summary,description,reporter,creator,assignee,labels,issuelinks,parent,subtasks,project,issuetype,updated`,
    );
    const d: any = await j(r, `getIssue ${key}`);
    const f = d.fields ?? {};
    const links: IssueLinkRef[] = [];
    for (const l of f.issuelinks ?? []) {
      if (l.outwardIssue) links.push({ key: l.outwardIssue.key, linkType: l.type?.outward ?? l.type?.name ?? 'linked', direction: 'outward' });
      if (l.inwardIssue) links.push({ key: l.inwardIssue.key, linkType: l.type?.inward ?? l.type?.name ?? 'linked', direction: 'inward' });
    }
    if (f.parent?.key) links.push({ key: f.parent.key, linkType: 'parent', direction: 'parent' });
    for (const s of f.subtasks ?? []) links.push({ key: s.key, linkType: 'subtask', direction: 'child' });
    return {
      key: d.key,
      id: d.id,
      projectKey: f.project?.key ?? String(d.key).split('-')[0],
      projectTypeKey: f.project?.projectTypeKey,
      issueType: f.issuetype?.name,
      summary: f.summary ?? '',
      description: f.description ?? null,
      reporter: mapUser(f.reporter),
      creator: mapUser(f.creator),
      assignee: mapUser(f.assignee) ?? null,
      labels: f.labels ?? [],
      links,
      updated: f.updated,
    };
  }

  private mapComment(c: any): JiraComment {
    const sd = (c.properties ?? []).find((p: any) => p.key === 'sd.public.comment');
    return {
      id: c.id,
      authorAccountId: c.author?.accountId,
      authorAccountType: c.author?.accountType,
      body: c.body ?? null,
      internal: sd ? !!sd.value?.internal : c.jsdPublic === false,
      created: c.created,
    };
  }

  async getComment(issueKey: string, commentId: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}?expand=properties`);
    return this.mapComment(await j(r, 'getComment'));
  }
  async listComments(issueKey: string, max = 50) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment?maxResults=${max}&expand=properties&orderBy=-created`);
    const d: any = await j(r, 'listComments');
    return (d.comments ?? []).map((c: any) => this.mapComment(c));
  }
  async addInternalComment(issueKey: string, paragraphs: string[], mentions: string[] = []) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        body: adfDoc(paragraphs, mentions),
        properties: [{ key: 'sd.public.comment', value: { internal: true } }],
      }),
    });
    const d: any = await j(r, 'addInternalComment');
    return String(d.id);
  }
  async setIssueProperty(key: string, prop: string, value: unknown) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${prop}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
    await j(r, 'setIssueProperty');
  }
  async getIssueProperty<T>(key: string, prop: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${prop}`);
    const d: any = await j(r, 'getIssueProperty', true);
    return d?.value as T | undefined;
  }
  async deleteIssueProperty(key: string, prop: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${prop}`, { method: 'DELETE' });
    if (r.status !== 404) await j(r, 'deleteIssueProperty');
  }
  async updateLabels(key: string, add: string[], remove: string[]) {
    if (!add.length && !remove.length) return;
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}?notifyUsers=false`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ update: { labels: [...add.map((l) => ({ add: l })), ...remove.map((l) => ({ remove: l }))] } }),
    });
    await j(r, 'updateLabels');
  }
  async getUser(accountId: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
    const d: any = await j(r, 'getUser');
    return mapUser(d)!;
  }
  async lastAssigneeChange(key: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}/changelog?maxResults=100`);
    const d: any = await j(r, 'changelog');
    const hist: any[] = d.values ?? [];
    for (const h of hist.slice().reverse()) {
      const it = (h.items ?? []).find((i: any) => i.field === 'assignee');
      if (it) return { fromAccountId: it.from ?? null, toAccountId: it.to ?? null, authorAccountId: h.author?.accountId, created: h.created };
    }
    return undefined;
  }
  async assign(key: string, accountId: string | null) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId }),
    });
    await j(r, 'assign');
  }
  async getProjectLead(projectKey: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
    const d: any = await j(r, 'getProject');
    return mapUser(d.lead);
  }
  async setCommentInternal(issueKey: string, commentId: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/comment/${commentId}/properties/sd.public.comment`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internal: true }),
    });
    await j(r, 'setCommentInternal');
  }
  async setCommentPublic(issueKey: string, commentId: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/comment/${commentId}/properties/sd.public.comment`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ internal: false }),
    });
    await j(r, 'setCommentPublic');
  }
  async deleteComment(issueKey: string, commentId: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`, { method: 'DELETE' });
    await j(r, 'deleteComment');
  }
  async createIssue(a: { projectKey: string; issueType: string; summary: string; description: AdfNode }) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { project: { key: a.projectKey }, issuetype: /^\d+$/.test(a.issueType) ? { id: a.issueType } : { name: a.issueType }, summary: a.summary, description: { version: 1, ...(a.description as object) } } }),
    });
    const d: any = await j(r, 'createIssue');
    return String(d.key);
  }
  async linkIssues(inwardKey: string, outwardKey: string, linkType = 'Relates') {
    const r = await this.asApp().requestJira(route`/rest/api/3/issueLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: { name: linkType }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } }),
    });
    await j(r, 'linkIssues');
  }
  async deleteIssue(key: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/${key}`, { method: 'DELETE' });
    await j(r, 'deleteIssue', true);
  }
  async searchByLabel(label: string, max = 50) {
    const jql = `labels = "${label}" ORDER BY updated DESC`;
    const r = await this.asApp().requestJira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${max}&fields=summary`);
    const d: any = await j(r, 'search');
    return (d.issues ?? []).map((i: any) => i.key);
  }
  async listProjects() {
    const r = await this.asApp().requestJira(route`/rest/api/3/project/search?maxResults=100`);
    const d: any = await j(r, 'projects');
    return (d.values ?? []).map((p: any) => ({ key: p.key, name: p.name, typeKey: p.projectTypeKey }));
  }
  async listIssueTypes(projectKey: string) {
    const r = await this.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
    const d: any = await j(r, 'issueTypes');
    return ((d.issueTypes ?? d.values ?? []) as any[]).map((t) => ({ id: String(t.id), name: String(t.name), subtask: Boolean(t.subtask) }));
  }
  async canView(key: string) {
    const r = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
    return r.ok;
  }
}
