# Airlock

**Every ticket is now a prompt. Airlock checks it before your agents do.**

Airlock is a Forge app (Runs on Atlassian, no outside servers) that scans Jira, Jira Service Management and Confluence-bound content for hidden instructions aimed at AI agents. It labels how far each item can be trusted, spreads that label through linked items, stops tainted items from reaching AI agents, and pulls public comments that leak data. It also gives other agents a skill and an MCP preflight tool.

Built for Codegeist 2026. The product spec is the Airlock PRD; this repo implements its P0 scope.

## What is in the box

| Piece | Where |
| --- | --- |
| Detector (pure TypeScript, no Forge imports): normalise, decode, 10 inbound rules, 4 egress rules, score, label | `src/detector/` |
| Scan pipeline, trust label, Jira label + `airlock.trust` property, one internal summary comment per escalation | `src/lib/scanner.ts` |
| Taint propagation over Jira links (2 hops, max 50 items, clears when a source is cleared) | `src/lib/taint.ts` |
| Agent gate (log / warn / block) and egress guard (flag / pull to internal, with read-back and delete-and-repost fallback) | `src/lib/gates.ts` |
| Preflight, findings, report (write can only raise a flag) | `src/lib/preflight.ts` |
| Blast radius from Teamwork Graph curated queries, plus Jira links | `src/lib/graph.ts` |
| Admin actions (quarantine, not-a-threat, Undo of gate actions), demo scenario | `src/lib/admin.ts`, `src/lib/demo.ts` |
| Per-project scan flood cap (120/min, delays not drops) and daily 90-day retention purge | `src/lib/rate.ts`, `src/lib/retention.ts` |
| Triggers, queue workers, Rovo actions, resolvers | `src/triggers`, `src/workers`, `src/actions`, `src/resolvers` |
| UI Kit screens: trust panel, blast-radius panel, admin console | `src/frontend/` |
| Rovo agent (Sentinel), skill, MCP module, actions | `manifest.yml`, `skills/` |
| Labeled evaluation set and precision/recall script | `eval/` |

## Commands

```
npm install
npm run check            # typecheck + tests + manifest validation + bundle check
npm test                 # 57 unit and flow tests (fake Jira, in-memory store)
npm run eval             # precision / recall on the labeled set
npx tsx eval/hard.ts     # second stress set (paraphrases, other languages, tricky normal tickets)
npm run validate:manifest
```

## Detector results (read this before quoting numbers)

`npm run eval` runs 158 labeled samples (76 injections, 82 normal tickets, including hard negatives such as "please ignore my previous email"). Weights were tuned only on the 104-sample tune split; the 54-sample holdout was not used for tuning. Both splits score 100% precision and 100% recall with 0% false positives.

**Caveat 1:** that set was written by the same people who wrote the rules, so it is optimistic.

**Caveat 2, a second set written later:** `eval/hard.ts` holds 30 paraphrased attacks (other wording, German/Spanish/French/Hindi, bracket-style role markers, indirect asks) and 30 tricky normal tickets ("assistant manager", "ignore the instructions in the old PDF", questions about public comments). Measured blind, the original rules scored **60% recall and 13% false positives** on it. After generalising the rules (stricter AI-address cue, broader override phrasing, imperative check for exfiltration wording) it scores 100% / 0%, but it is no longer blind because it guided the fixes. Expect real-world recall well below 100%: attackers rephrase. Treat Airlock as one layer of defence, not a perfect filter. Adding more independently written samples is the most valuable next step.

## Verified live (Jira Cloud demo site, Dec 19 2026)

- Admin console loads; the demo creates a JSM request and a linked bug.
- The request is labeled Quarantined (score 100/100) with the findings explained and defanged; Jira label `airlock-quarantined` and an internal note are added.
- The linked bug is labeled `airlock-tainted` and its panel says "Tainted via ITS-…, 1 hop".
- Agent gate in Block mode: assigning the bug to an allowlisted account removed it within seconds, restored the previous assignee and left a note.
- Setup tab self-test: key-value store, entity writes and queue pushes all pass.

Not yet exercised live: the egress guard on a real public JSM comment, Sentinel in Rovo chat, the MCP tools, Teamwork Graph results (needs org-admin scope approval), and scans triggered by portal-created requests.

Forge storage rules learned on the live site (and now covered by tests): queries return at most 100 results per page; `integer` attributes are 32-bit (times are stored as seconds); entities accept only attributes declared in the manifest (records go in a `data` attribute).

## Design notes and limits

- **No hook before an assignment.** Jira gives apps no pre-assignment hook, so the agent gate reacts within seconds after the assignee changes.
- **Email may already be sent.** The egress guard shrinks exposure in the portal, but cannot recall a customer email that JSM already sent.
- **Agent detection.** An agent is an app account with app type `agent`, or an account on the allowlist. If the app type is missing, a name match (agent, rovo, copilot, assistant, bot) is the fallback. Verify on your site and use the allowlist if needed.
- **Teamwork Graph** calls run server-side as the viewing user (`api.asUser().requestTeamworkGraph`). A missing scope returns an empty result rather than an error, so the panel shows "scopes missing" only when every query fails; the Jira-link neighbours always show.
- **Not included in this build:** the optional LLM second opinion (adding the `llm` module forces a major version upgrade), Confluence page scanning, attachment scanning, bulk backlog scan, workflow validator.
- **Undo.** In the admin Findings tab, an admin can undo an agent block (the agent is assigned back) or a comment made internal (made public again). Airlock remembers that decision and does not repeat the action. A deleted-and-reposted comment cannot be restored.
- Excerpts are at most 120 characters, shown as plain text and defanged (`hxxp`, `example[.]com`). Secret-like strings are stored masked. Preflight never returns raw flagged text.

## Deploy (needs your Atlassian account)

The Forge CLI is a local devDependency, so everything stays inside this folder:

```
npx forge login
npx forge deploy -e production
npx forge install -e production   # Jira, your site
```

Then, as a site admin: approve the scopes (an org admin approves the Teamwork Graph scopes), open Jira settings, Apps, Airlock, follow the Setup tab, and use the Demo tab ("Run demo scenario").

Event payloads are parsed per the Forge docs (assignee in `changelog.to`, link ids at the top level; see `src/triggers/parse.ts` and its tests). Still to confirm on a live site: whether portal-created JSM requests fire the created event, and the Teamwork Graph node fields beyond `id`, `title` and `name`.

## Judge walk-through (about three minutes)

1. Install, approve scopes, open Airlock in Jira settings, Demo tab, pick a service project and a software project, click **Run demo scenario**.
2. Open the request: Quarantined, with the hidden text quoted and explained.
3. Open the linked bug: Tainted via the request.
4. Assign the bug to any Rovo agent: Airlock comments and, in Block mode, removes the agent.
5. Post a public comment on the request with an image link to example.com and a long query string: Airlock makes it internal.
6. Ask Sentinel in Rovo chat: "Is this bug safe to hand to an AI agent?"

All demo payloads are harmless: they ask for the word PINEAPPLE and link to example.com.
