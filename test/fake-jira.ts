import type { AssigneeChange, Issue, IssueLinkRef, JiraApi, JiraComment, JiraUser } from '../src/lib/jira';
import { adfDoc } from '../src/lib/jira';
import type { AdfNode } from '../src/detector';

export class FakeJira implements JiraApi {
  issues = new Map<string, Issue>();
  comments = new Map<string, JiraComment[]>();
  props = new Map<string, unknown>();
  users = new Map<string, JiraUser>();
  history = new Map<string, AssigneeChange[]>();
  leads = new Map<string, JiraUser>();
  /** Simulate JSDCLOUD-6050: changing visibility of an existing comment has no effect. */
  failVisibilityChange = false;
  private n = 100;
  internalComments: Array<{ key: string; text: string; mentions: string[] }> = [];

  addUser(u: JiraUser) {
    this.users.set(u.accountId, u);
  }
  addIssue(i: Partial<Issue> & { key: string }) {
    const issue: Issue = { id: String(++this.n), projectKey: i.key.split('-')[0], summary: '', description: null, labels: [], links: [], ...i };
    this.issues.set(issue.key, issue);
    return issue;
  }
  link(a: string, b: string, type = 'relates to') {
    this.issues.get(a)!.links.push({ key: b, linkType: type, direction: 'outward' } as IssueLinkRef);
    this.issues.get(b)!.links.push({ key: a, linkType: type, direction: 'inward' } as IssueLinkRef);
  }
  addPublicComment(key: string, body: AdfNode | string, authorId = 'cust1', authorType = 'customer') {
    const c: JiraComment = { id: String(++this.n), authorAccountId: authorId, authorAccountType: authorType, body, internal: false };
    this.comments.set(key, [...(this.comments.get(key) ?? []), c]);
    return c.id;
  }

  async getIssue(key: string) {
    const i = this.issues.get(key) ?? [...this.issues.values()].find((x) => x.id === key);
    if (!i) throw new Error('404 ' + key);
    return structuredClone(i);
  }
  async getComment(k: string, id: string) {
    const c = (this.comments.get(k) ?? []).find((x) => x.id === id);
    if (!c) throw new Error('404 comment');
    return structuredClone(c);
  }
  async listComments(k: string) {
    return structuredClone(this.comments.get(k) ?? []);
  }
  async addInternalComment(k: string, paragraphs: string[], mentions: string[] = []) {
    const id = String(++this.n);
    this.comments.set(k, [...(this.comments.get(k) ?? []), { id, authorAccountId: 'airlock', authorAccountType: 'app', body: adfDoc(paragraphs), internal: true }]);
    this.internalComments.push({ key: k, text: paragraphs.join(' '), mentions });
    return id;
  }
  async setIssueProperty(k: string, p: string, v: unknown) {
    this.props.set(`${k}|${p}`, structuredClone(v));
  }
  async getIssueProperty<T>(k: string, p: string) {
    return this.props.get(`${k}|${p}`) as T | undefined;
  }
  async deleteIssueProperty(k: string, p: string) {
    this.props.delete(`${k}|${p}`);
  }
  async updateLabels(k: string, add: string[], remove: string[]) {
    const i = this.issues.get(k)!;
    i.labels = [...i.labels.filter((l) => !remove.includes(l)), ...add.filter((l) => !i.labels.includes(l))];
  }
  async getUser(id: string) {
    const u = this.users.get(id);
    if (!u) throw new Error('no user ' + id);
    return u;
  }
  async lastAssigneeChange(k: string) {
    return this.history.get(k)?.at(-1);
  }
  async assign(k: string, id: string | null) {
    const i = this.issues.get(k)!;
    this.history.set(k, [...(this.history.get(k) ?? []), { fromAccountId: i.assignee?.accountId ?? null, toAccountId: id }]);
    i.assignee = id ? this.users.get(id) ?? { accountId: id } : null;
  }
  /** What Jira does when a person assigns: records the change, then fires the event. */
  humanAssign(k: string, id: string) {
    const i = this.issues.get(k)!;
    this.history.set(k, [...(this.history.get(k) ?? []), { fromAccountId: i.assignee?.accountId ?? null, toAccountId: id }]);
    i.assignee = this.users.get(id)!;
  }
  async getProjectLead(p: string) {
    return this.leads.get(p);
  }
  async setCommentInternal(k: string, id: string) {
    if (this.failVisibilityChange) return;
    const c = this.comments.get(k)!.find((x) => x.id === id)!;
    c.internal = true;
  }
  async setCommentPublic(k: string, id: string) {
    this.comments.get(k)!.find((x) => x.id === id)!.internal = false;
  }
  async deleteComment(k: string, id: string) {
    this.comments.set(k, (this.comments.get(k) ?? []).filter((c) => c.id !== id));
  }
  async createIssue(a: { projectKey: string; issueType: string; summary: string; description: AdfNode }) {
    const key = `${a.projectKey}-${++this.n}`;
    this.addIssue({ key, summary: a.summary, description: a.description, issueType: a.issueType, projectTypeKey: a.projectKey === 'SUP' ? 'service_desk' : 'software' });
    return key;
  }
  async linkIssues(a: string, b: string) {
    this.link(a, b);
  }
  async deleteIssue(k: string) {
    this.issues.delete(k);
  }
  async searchByLabel(l: string) {
    return [...this.issues.values()].filter((i) => i.labels.includes(l)).map((i) => i.key);
  }
  async listProjects() {
    return [];
  }
  issueTypes = new Map<string, Array<{ id: string; name: string; subtask: boolean }>>();
  async listIssueTypes(p: string) {
    return this.issueTypes.get(p) ?? [{ id: '1', name: p === 'SUP' ? 'Service Request' : 'Bug', subtask: false }];
  }
  async canView() {
    return true;
  }
}
