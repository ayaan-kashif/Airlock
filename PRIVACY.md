# Airlock privacy policy

Airlock is a Forge app that runs entirely on Atlassian's infrastructure (Runs on Atlassian). It has no external servers and makes no outbound calls outside Atlassian.

## What it processes
- The text of Jira work items, Jira Service Management requests and their comments, to check them for instructions aimed at AI agents.
- Account ids of reporters, assignees and comment authors, only to tell customers, people and AI agents apart.

## What it stores, and where
Stored in the app's own Forge storage on your Atlassian site:
- Trust records: a label and score per item.
- Findings: rule id, a short excerpt (at most 120 characters, defanged, with secret-like strings masked) and the time.
- An audit trail of the actions Airlock took.

It also writes a label and an issue property (`airlock.trust`) to each scanned item in Jira.

Findings and audit records are deleted automatically after 90 days. Uninstalling the app removes its Forge storage.

## What it does not do
- It does not send data outside Atlassian.
- It does not sell or share data.
- It does not use data to train any model.

## Contact
Open an issue at https://github.com/ayaan-kashif/Airlock/issues
