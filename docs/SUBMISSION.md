# Airlock: Devpost submission material

Text for the Codegeist 2026 form (deadline: Dec 22, 2026, 12:00 PM PST). Only two things are left for you to fill in: the installation link and the YouTube link.

## Name and tagline
**Airlock**: Every ticket is now a prompt. Airlock checks it before your agents do.

## Elevator pitch (short)
Jira lets teams hand work to AI agents, and those agents read text anyone can write, including outside customers. Airlock scans Jira, Jira Service Management and Confluence-bound content for hidden instructions aimed at AI agents, labels how far each item can be trusted, follows that label through linked items and the Teamwork Graph, stops tainted items from reaching agents, and pulls public comments that leak data. It also gives any Rovo agent a safety skill and any MCP client a preflight tool. Everything runs on Forge, inside Atlassian.

## Category and bonus prizes
- Category: Apps for Software Teams
- Bonus prizes: Best Agents, Best app with Atlassian MCP, Best Teamwork Graph integration

## Inspiration
Jira made agents assignable, and researchers showed that tickets, links and files can steer Atlassian AI (Cato CTRL "Living off AI", Varonis "RovoBlast", PromptArmor). Existing tools scan for secrets and personal data; none looked at instructions hidden in tickets.

## What it does
- Scans every request, work item and comment when it arrives, including hidden text (white-on-white, zero-width and Unicode tag characters), encoded blobs, role-spoofing markup, prefilled-prompt links and data-carrying links.
- Labels each item Trusted, External, Suspicious or Quarantined, writes the label as an issue property and a Jira label (searchable in JQL, usable in automation), and explains every finding in plain words with a short defanged excerpt.
- Spreads taint along issue links, two hops, so a bug escalated from a flagged request is flagged too.
- Agent gate: when a tainted item is assigned to an AI agent, Airlock warns, or removes the agent and restores the previous assignee.
- Egress guard: a public JSM comment that carries a data-leaking link, a secret or an internal reference is switched to internal, with a read-back check and a delete-and-repost fallback.
- Airlock Sentinel (read-only Rovo agent), a reusable "Handle untrusted content" skill, and an MCP module with preflight, findings and report tools.
- Blast-radius panel built on Teamwork Graph curated queries, each neighbour shown with its Airlock label.
- Admin console: findings feed, audit trail with Undo for gate actions, per-project policy, rule switches, setup checklist, one-click demo.
- Operations: a per-project scan flood cap (excess scans are delayed, never dropped) and a daily job that deletes findings and audit records after 90 days.

## How we built it
A pure TypeScript detector (no Forge imports, so the same code runs in the app and in tests), Forge triggers feeding two queues with retry and a per-project flood cap, custom entities for findings, trust records and an audit trail, UI Kit screens, Rovo agent/skill/MCP modules, and Teamwork Graph curated queries called as the viewing user. No external servers: Runs on Atlassian.

## Challenges
- Teamwork Graph calls only run as the current user, so background taint uses Jira links and the graph adds cross-product context in views and agent tools.
- Telling AI agents from people: app accounts may not report an app type, so there is an allowlist and a conservative fallback.
- Changing a comment's visibility is not always honoured by JSM, so the guard reads the comment back and falls back to delete-and-repost.
- The first live run found bugs that unit tests with a fake Jira could not: Forge storage allows at most 100 results per page, 32-bit integer attributes, and only declared attributes; JSM projects name issue types differently per site; Jira needs ADF version 1. Each was fixed, covered by a test, and a platform self-test was added to the Setup tab so admins can check storage and queues on their own site.
- Keeping false positives low: words like "agent", "assistant" and "ignore previous email" are everyday support language.

## Accomplishments (be honest in the video)
- 57 automated tests, including end-to-end flows against a fake Jira.
- Verified live on a Jira Cloud site: the demo request is Quarantined (score 100/100) with each finding explained, the linked bug shows Tainted via the request, and assigning the bug to an account on the agent list in Block mode removes it within seconds, restores the previous assignee and leaves a note.
- Detector evaluation: 158 labeled samples score 100% precision and recall (tune and holdout), but that set was written alongside the rules. A second, later set of 60 paraphrased attacks and tricky normal tickets scored 60% recall and 13% false positives when measured blind; the rules were then generalised to 100% and 0%. Real-world recall will be lower. Airlock is one layer of defence, not a perfect filter.
- Nothing leaves Atlassian.

## What's next
Confluence and attachment scanning, workflow validators that stop an agent transition outright, an optional Forge LLM second opinion, and a Marketplace listing.

## Built with
Forge, TypeScript, UI Kit, Rovo, Teamwork Graph, MCP, Jira, Jira Service Management

## Thumbnail
`docs/media/thumbnail.png` (1200 x 900, 4:3). Source: `docs/media/thumbnail.html`.

## Links
- Code: https://github.com/ayaan-kashif/Airlock
- Installation link: [copy it from https://developer.atlassian.com/console/myapps/62e85e7d-827c-4c42-8c87-071f00480acf/manage/distribution (sharing is already on, Jira selected)]
- Demo video: [upload docs/media/airlock-demo.mp4 (2:45) to YouTube, add docs/media/airlock-demo.srt as captions, paste the link]

## Testing instructions (for judges)
1. Use a site with Rovo (Standard, Premium or Enterprise, or a Forge demo site).
2. As a site admin, open the installation link and approve the scopes. An org admin must approve the Teamwork Graph scopes.
3. Open Jira settings, Apps, Airlock, and follow the Setup tab.
4. In Rovo Studio, open Airlock Sentinel and turn on its Work item surface.
5. For the MCP demo only: in Atlassian Administration, open Apps, Sites, your site, Connected apps, Airlock, and turn on its tools.
6. In Airlock's Demo tab, pick one Jira Service Management project and one software project, click **Run demo scenario**, then:
   - Open the request: it shows Quarantined, with the hidden text quoted and explained.
   - Open the linked bug: it shows Tainted via the request.
   - Assign the bug to any Rovo agent (or to any account you add to the agent allowlist on the Policies tab): Airlock comments, and in Block mode removes it and restores the previous assignee.
   - Post a public comment on the request with an image link to example.com and a long query string: Airlock makes it internal.
   - Ask Sentinel in Rovo chat: "Is this bug safe to hand to an AI agent?"
7. Optional: Setup tab, **Run self-test** checks storage and the scan queue on your site.

All demo payloads are harmless: they ask for the word PINEAPPLE and link only to example.com.

## Video
`docs/media/airlock-demo.mp4`: 2 minutes 45 seconds, 1280x720, narrated, built from live screens of the demo site (see `video/README.md`). Captions: `docs/media/airlock-demo.srt`. The narration script is `video/script.json`.

Scenes: the problem; the admin Demo tab; the request labeled Quarantined; the explained findings; the bug Tainted via the request; the agent gate reversing an assignment; the admin overview; Sentinel, skill, MCP and Teamwork Graph; honest results; closing.

Not shown live in the video (described only): the egress guard on public comments, Sentinel in Rovo chat, the MCP tools and the blast-radius panel. If you record your own video, add those.
