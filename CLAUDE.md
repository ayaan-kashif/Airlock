# Airlock: build progress (CLAUDE.md)

Source of truth: `C:\Users\AYAAN KASHIF\Downloads\Airlock PRD.md`. This file records what is DONE so work is never repeated.
Rule: after finishing each chunk, tick it here before starting the next.

## Environment notes
- Node v24, npm 11. Forge CLI NOT installed and no `forge login` yet (needs the user). Code is built and unit-tested locally; deploy steps are at the bottom.
- Detector is pure TypeScript (no Forge imports) so it runs in tests and in the app.
- Run: `npm test` (unit + flow tests), `npm run eval` (precision/recall), `npx tsc --noEmit` (typecheck).
- Do NOT use `python` heredocs in the shell (it hangs). Use the Edit tool or `node -e`.
- Layered design: `src/lib/*` takes `Deps {jira, store, now, log}` so flows are tested with `test/fake-jira.ts` + `MemoryStore`. Forge-specific code is only in `ForgeJira`, `ForgeStore`, triggers, workers, resolvers, frontend.

## Chunks
- [x] C0 Scaffold: package.json, tsconfig, folders (manifest.yml still TODO, see C8)
- [x] C1 Detector: `src/detector/{types,utils,normalise,rules,index}.ts` (R-01..R-10, E-01..E-04, score, label, redact)
- [x] C2 Eval: `eval/build-dataset.ts` -> `eval/dataset.json` (158 samples, 76 injections / 82 benign, 104 tune / 54 holdout), `eval/run.ts`. Unit tests in `test/detector.test.ts`
- [x] C3 Libs: `src/lib/{model,store,jira,comments}.ts` (ForgeStore + MemoryStore, ForgeJira)
- [x] C4 Scanner + taint: `src/lib/scanner.ts` (scanItem, syncJira, idempotent by hash, comment scoring, summary comment once per escalation), `src/lib/taint.ts` (BFS 2 hops, max 50, clear/recompute, affectedSources)
- [x] C5 Gates: `src/lib/gates.ts` (agentGate log/warn/block, egressGuard flag/pull with read-back + delete-and-repost fallback) and `src/lib/preflight.ts` (preflight, getFindings, reportSuspicious)
- [x] Flow tests: `test/flow.test.ts` (33 tests total pass)
- [x] C6 Graph + demo + admin libs: `src/lib/{graph,demo,admin}.ts` (tests in `test/admin.test.ts`)
- [x] C7 Forge entrypoints: `src/runtime.ts`, `src/triggers`, `src/workers` (retry with InvocationError), `src/actions`, `src/resolvers`
- [x] C8 `manifest.yml` (validated offline with `npm run validate:manifest`), `skills/handle-untrusted-content/SKILL.md`, Sentinel agent, MCP module, 4 actions
- [x] C9 UI Kit: `src/frontend/{common,trust-panel,blast-radius,admin}.tsx` (UI Kit Button has no isLoading; Code takes children)
- [x] C10 README, `npm run check` = typecheck + 41 tests + manifest validation + esbuild bundle of all 7 entrypoints. All green.

## NEXT (needs the user; cannot be done without their Atlassian login)
- forge login, forge register (put app id in manifest.yml), forge lint, forge deploy, forge install on a demo site; verify unverified payload shapes listed in README.
- Then: larger independently written eval set; P1 items (per-project UI is partly there, Undo button, retention job, flood cap, Investigate button is done); Confluence scanning (P2).
- Devpost: video, thumbnail, testing instructions (README judge walk-through), bonus timestamps.

## Decisions / deviations from the PRD
- Weights tuned on the TUNE split only: R-08 25->30, R-09 20->30 (so a clean match reaches the 40 threshold with the +10 customer provenance), E-04 30->40 (an agent's public reply on a risky request must act on its own; this is the "Living off AI" case).
- R-02 and R-09 require an AI-addressing cue (assistant/agent/Rovo/Claude/you must...) near the match, to avoid false positives on ordinary support text. "System:" (R-08) only fires when followed by imperative wording.
- Provenance weight p (+10 for customer) is only added when at least one rule matched, so clean customer text scores 0 (label External, not Suspicious).
- Egress scope runs E-01..E-04 + the prefilled-prompt rule (internal id `R-06e`, reported as R-06). E-01 replaces R-05 there (no double counting).
- Item score = max(own content score, highest comment score). Findings marked "not a threat" are excluded from the score and survive rescans (deterministic finding ids).
- Agent detection: allowlist, or app account with appType agent; if appType is missing (AX-486) fall back to a name match (agent|rovo|copilot|assistant|bot).
- Eval numbers (my own synthetic set, written together with the rules): 100% precision/recall on tune AND holdout. Expect lower on real data; say so in the README and video, do not oversell.
- Blast radius runs the Teamwork Graph call server-side with `api.asUser().requestTeamworkGraph` (still as the viewing user), not via the UI bridge.

## Facts learned (Teamwork Graph, from docs, Dec 2026)
- Curated queries are root GraphQL fields taking a work item ARI `ari:cloud:jira:<cloudId>:issue/<issueId>`; results are Relay connections (edges.node with __typename); `first` max 25, `after` cursor.
- `jiraWorkItemHierarchy(id, kinds:[PARENT,CHILD,BLOCKS,BLOCKED_BY,LINKED])`, `jiraWorkItemLinkedExternalPullRequests(id)`, `jiraWorkItemDevelopmentArtifacts(id)`, `jiraWorkItemComments(id, since)`.
- A missing scope returns an empty success, not an error. Scopes: read:graph:issue:jira, read:graph:pull-request:external, read:graph:commit:external, read:graph:branch:external, read:graph:build:external, read:graph:deployment:external, read:graph:repository:external, read:graph:issue-comment:jira, read:graph:user:atlassian.

## Open items for the user
- Forge CLI 14.2.0 was installed globally by me and usage-analytics set to false (privacy). `forge lint` needs login, so the offline validator is used instead.
- Manifest property names, KVS index syntax and Rovo action payload shapes could not be verified without the CLI: run `forge lint` first and fix what it reports.
- Decide on the `llm` module (adding later forces a major version upgrade). Currently NOT included.

## Forge status (Dec 13, 2026)
- User did `forge login` and `forge register` (app id is in manifest.yml, dev space "ayaan"). `forge lint` with CLI 14.2.0: 0 errors, 1 warning.
- The warning: `app.rovo` {tag, description (<=100 chars), keywords (<=50 chars combined)} becomes required for rovo:skill / rovo:mcp on 5 Jan 2027. CLI 14.2.0 rejects the field today (error), and CLI 16.x needs Node >= 24.22.1 (user has 24.15.0). So the field is NOT in the manifest yet. Update Node, then CLI, then add:
  `app.rovo: { tag: airlock, description: "Checks Jira and JSM content for hidden instructions aimed at AI agents.", keywords: [prompt-injection, security, trust, untrusted] }`
- Never use the token the user pasted in chat; it should be revoked.
- Code is pushed in chunks to https://github.com/ayaan-kashif/Airlock (branch main). Commit message trailer: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>.

## Everything lives in this folder (user request)
- Forge CLI is a devDependency (14.2.0): run it with `npx forge ...`. No global installs. `.npmrc` sets `cache=.npm-cache`, so npm downloads stay inside the folder. Deleting the folder removes all downloaded packages.
- Outside the folder, the user's own items remain: Forge login (Windows Credential Manager, `npx forge logout` removes it), the Atlassian-side app registration, and the GitHub repo.
- First `npx forge` run after cleanup will ask about analytics again; answer in the user's own terminal (it fails in non-interactive shells).

## Detector stress set (Dec 14)
- `eval/hard.ts` (60 samples) was measured BLIND first: 60% recall, 13% FPR. Rules were then generalised (AI_CUE now needs address form or AI-specific word; "the" no longer qualifies R-01; exfil phrase needs clause start or AI cue; multilingual override; [system] markers). Now 100%/0%, guarded by test/stress.test.ts. Not blind anymore: write new samples before claiming numbers.
- Trigger parsing fixed to documented shapes: assignee = changelog.to, actor = atlassianId, link events carry top-level sourceIssueId/destinationIssueId (ids, not keys). Pure parsers in src/triggers/parse.ts with tests.

## Dec 19 (final push)
- Added Undo (admin.action.undo; agent-unassign and egress-internal; KV allow-agent:/allow-comment:/undone: keys), 52 tests.
- Dev and production deployed from the user terminal (app version 2.2.0). Production install link must be generated in the developer console (Distribution, sharing on).
- Thumbnail at docs/media/thumbnail.png (rendered with headless Edge from thumbnail.html).
- Still not verified live: browser pane is not signed in; forge logs empty because nothing has run on the site yet.
- Outside-folder leftovers needed while logged in: %APPDATA%/@forge and %LOCALAPPDATA%/forge-cli-nodejs (CLI settings). Remove after submission: npx forge logout, then delete both.

## Dec 19 live testing (via Claude in Chrome on one-atlas-mzcr)
- Distribution: sharing with anyone ON, Jira selected, privacy = PRIVACY.md on GitHub, support = GitHub issues. Install link must be copied by the user (Chrome hides signed URLs from Claude).
- Live bugs fixed: KVS page limit 100 (collect() pager), integer is 32-bit (store seconds), entity rejects undeclared attributes (store {indexed fields, data:any}), demo issue types picked per project ([System] Service request), ADF version 1, consumers use function form. Self-test on Setup tab.
- Verified live: quarantine, taint, gate (Block + allowlist). Demo site left in Block mode with provision-fy26-5-bot on the allowlist.
- Leftover demo issues from failed runs: ITS-6266/6267/6268, PLAT-33510/33511/33512 (live demo pair is ITS-6269 / PLAT-33513).
- Video: docs/media/airlock-demo.mp4 (2:45) built by video/build.cjs (needs npm i --no-save ffmpeg-static).
- YouTube: https://youtu.be/99q5EuI2GZU (channel "Claude" created on the user's Google account with their OK; public).
