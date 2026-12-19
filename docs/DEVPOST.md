## Inspiration

Jira now lets teams assign work to AI agents, and Rovo reads tickets, comments and links to do that work. But anyone can write a ticket, including outside customers through a service portal. Security researchers have already shown that text hidden in a ticket can steer Atlassian AI into leaking data. A person sees an ordinary support request; the agent sees instructions.

Existing tools look for secrets and personal data. Nothing checked tickets for instructions aimed at AI. **Every ticket is now a prompt**, so we built Airlock to check it before the agents do.

## What it does

- **Scans** every Jira work item, JSM request and comment when it arrives, including text people can't see: white-on-white text, zero-width and Unicode tag characters, base64 or hex blobs, fake role markers, prefilled-prompt links and links built to carry data out.
- **Labels trust**: Trusted, External, Suspicious or Quarantined. The label is written as a Jira label and an issue property (usable in JQL and automation), and every finding is explained in plain words with a short, defanged excerpt.
- **Follows taint** along issue links (two hops), so a bug escalated from a poisoned request is flagged too.
- **Agent gate**: when a tainted item is assigned to an AI agent, Airlock warns, or in Block mode removes the agent, restores the previous assignee and leaves a note.
- **Egress guard**: a public JSM comment that carries a data-leaking link, a secret or an internal reference is switched to internal.
- **For other agents**: a read-only Rovo agent (Airlock Sentinel), a reusable "Handle untrusted content" skill, and an MCP module with preflight, findings and report tools.
- **Blast radius** panel built on Teamwork Graph queries, with each neighbour's Airlock label.
- **Admin console**: findings, audit trail with Undo, per-project policies, rule switches, a one-click demo and a platform self-test.

## How we built it

- **Forge, Runs on Atlassian**: no outside servers. Nothing leaves Atlassian.
- **Detector**: pure TypeScript with no Forge imports, so the same code runs in the app and in tests. Pipeline: normalise (ADF, Unicode, hidden text) → decode → match 14 rules → score → label:

$$\text{score} = \min\Big(100,\ \sum_{\text{distinct rules}} w_r + p_{\text{customer}}\Big)$$

- **Event pipeline**: Forge triggers parse events and push jobs onto two queues; workers scan, gate and spread taint, with retries and a per-project flood cap.
- **Storage**: Forge custom entities for trust records, findings and the audit trail, with a daily job that deletes records after 90 days.
- **UI**: UI Kit for the issue panels and the admin page; Rovo agent, skill, MCP module and actions declared in the manifest.
- **Tests**: 57 automated tests, with end-to-end flows against a fake Jira.

## Challenges we ran into

- **False positives.** "Agent", "assistant" and "ignore my previous email" are everyday support words. A blind stress test of 60 new samples first scored only **60% recall and 13% false positives**. We generalised the rules (an AI-address cue, imperative checks, multilingual overrides) to reach 100% and 0% on that set, but it is no longer blind. Real attackers rephrase, so Airlock is one layer of defence, not a silver bullet.
- **The first live run.** Unit tests passed, then the real site found seven bugs: storage queries return at most 100 rows, `integer` attributes are 32-bit, entities reject undeclared attributes, sites name issue types differently, and Jira requires ADF version 1. Each one is fixed and covered by a test, and we added a self-test button so any admin can check storage and queues on their own site.
- **No pre-assignment hook.** Jira has no hook before an assignment, so the gate reacts within seconds after it.
- **Telling agents from people.** App accounts don't always report their type, so there is an allowlist and a cautious fallback.

## What we learned

- Prompt injection in work tools is a data-flow problem, not just a text problem: following taint through links matters as much as detecting it.
- Measure blind before you tune, and say what your numbers can't prove.
- Test on a real site early. The platform's limits only show up live.

## What's next

Confluence and attachment scanning, a workflow validator that stops agent transitions outright, an optional Forge LLM second opinion, and a Marketplace listing.
