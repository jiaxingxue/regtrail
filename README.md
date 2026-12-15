# RegTrail

**Test where the data lives. Decide with full context.**

RegTrail is an Atlassian Forge app for **regulatory compliance testing and monitoring** in banking and fintech. A sponsor bank and its fintech partners run cited, versioned rule packs (Reg E error resolution, 12 CFR 1005.11; CFPB complaint timeliness) **on demand, continuously, and before deadlines are missed**, on data that never leaves its owner.

- **RegTrail Test Runner:** a remote agent you can assign or @mention on Jira work items (Forge `rovo:agentConnector`, A2A 1.0).
- **RegTrail Assistant:** a Rovo agent with actions for Rovo Chat.
- **Runners** execute the rules where the data lives (bank, fintech partner, testing firm, or the built-in demo runner) and return only aggregates, tokenized references and hashes.
- **Context Pack + decision log** in Jira: the rule and citation, procedure, owners, prior runs, open issues and MRAs, and what was already decided.

> Not legal advice: validate rule packs with your compliance team. All demo data is synthetic and fictional.

Built for **Codegeist 2026** (Apps for Specialized Industries — finance).

## Repo
| Path | What |
|---|---|
| `docs/BUILD-SPEC.md` | Build source of truth |
| `docs/COORDINATOR-PROMPT.md` | Prompt for the cloud coordinator agent |
| `docs/design/` | Design history (v6–v10) |
| `docs/spikes.md`, `test/fixtures/a2a/` | Verified platform behavior and real recorded payloads |
| `packages/rules` | Calendar, rule packs, testing math, radar, scope grammar |
| `packages/runner` | Runner CLI, data connectors, demo data generator |
| `services/gateway` | Hosted gateway (A2A endpoint, job queue, persistence) |
| `app/` | Forge app |
| `spike-kit/` | Dec 14 spike (reference only) |
