# RegTrail — Regulatory Compliance Testing & Monitoring (Banking / Fintech): Design and Action Plan (v6)

**Tagline:** *Rules-as-code compliance testing for banks and their fintech partners: every dispute clock, every complaint deadline, every exception, traced to the regulation and to the fix.*
**Hackathon:** Codegeist 2026 · https://codegeist2026.devpost.com/
**Deadline:** Tue Dec 22, 2026, 12:00 pm PT · **Target submit:** Mon Dec 21, 5:00 pm PT
**Author:** Chris (Jiaxing Xue), solo, with cloud coding agents
**Version:** v6 · Sun Dec 13, 2026 · Same architecture patterns as v4 (ChangeTrail) and v5 (AuditTrail)

> **Not legal advice.** RegTrail encodes regulatory timing rules as configurable, cited, versioned rule packs. A bank's compliance team must validate them against its own procedures and counsel's interpretation. Say this in the app and in the video.

---

## 0. What v6 is

v4 covered change management and v5 covered the external audit. v6 covers **regulatory compliance testing and monitoring**: the second-line compliance function at a bank, and the oversight a **sponsor bank** must run over its **fintech partners** (Banking-as-a-Service, BaaS).

**MVP regulation family:** consumer payments.
- **Regulation E error resolution** (12 CFR 1005.11, debit card and P2P disputes).
- **CFPB complaint response timeliness.**

These two are chosen because their requirements can be checked deterministically, they generate high volumes, and they appear in recent consent orders. The design is a **generic testing engine** with rule packs, so Reg Z billing errors, BSA/AML (CTR/SAR timeliness), or fair lending checks are later rule packs, not rewrites.

---

## 1. Hackathon fit and choosing among v4 / v5 / v6

### 1.1 How RegTrail answers the challenge text

| Challenge phrase | RegTrail feature |
|---|---|
| "Shared understanding of who's doing what, **what's already been decided**, and what needs to happen next" | Every issue shows the regulation clause, the procedure page, prior test results, **prior exam findings and commitments** (MRAs: "Matters Requiring Attention"), the partner responsible and the remediation owner |
| "Surfacing the right knowledge at the right moment" | **Dispute Clock**: the case shows the statutory deadline that applies *right now* with its citation; the tester sees the procedure and last quarter's result while testing |
| "Connecting work across silos" | Links **two organizations** (sponsor bank ↔ fintech partner) and their tools: support desk, card processor exports, CFPB portal export, Jira, JSM, Confluence |
| "Turning organizational data into a decision that actually moves work forward" | Deterministic exceptions → issue severity → **lookback scoping** (affected cases and amounts) → remediation → validation testing; KRI breaches escalate a partner's risk tier |
| "Ship with confidence" | The bank can show examiners that partner programs are monitored on **100% of cases**, not a quarterly spreadsheet sample |

**Category:** **Apps for Specialized Industries (finance).** This is the closest match of the three versions to "turn insider knowledge into solutions."

### 1.2 Comparing the three versions

| | v4 ChangeTrail | v5 AuditTrail | **v6 RegTrail** |
|---|---|---|---|
| Domain | IT change management | External audit (SOC 2 / SOX) | Regulatory compliance testing (Reg E, complaints; BaaS oversight) |
| Who | Engineering, CAB, IT audit | Compliance, control owners, auditors | Bank compliance testing, BSA/consumer compliance officers, fintech partner ops, risk committee |
| Third-party tools | GitHub, Actions, Argo CD, Jenkins, PagerDuty, Okta | Excel PBC lists, Workday, Okta, GitHub, AWS IAM, GRC tools | **Support desks (Zendesk, Salesforce Service Cloud), card processor dispute exports, CFPB Company Portal export, BaaS partner data files**, GRC tools (Ncontracts, Archer, AuditBoard) |
| Pain strength | Strong | Strong | **Very strong and current** (multiple sponsor-bank consent orders, Reg E violations, lookbacks) |
| Novelty on Atlassian | Medium (adjacent apps exist) | Medium (GRC tools integrate with Jira) | **High** (rules-as-code regulatory testing and two-organization oversight inside Jira/JSM is rare) |
| Judges understand it in 20 seconds? | Yes | Yes | **Needs a human hook** ("a customer is waiting for $480 of stolen money back; the law gives the bank 10 business days") |
| Build risk | Medium | Medium-high (UI surface) | **Medium** (core is a rules engine + imports + dashboards: your analytics strength) |
| Fit to your background | Strong | Strongest for audit | **Strongest overall** (banking + compliance + data analytics) |

**Recommendation:** v6 has the best chance in **Specialized Industries** if you can explain Reg E simply in the video (section 11 has the script). v5 is the broader fallback; v4 is the safest technical demo. Decide after today's spikes, and build only one.

---

## 2. The real-world workflow RegTrail models

### 2.1 How a BaaS consumer-payments program actually runs

```
Consumer (fintech app user)
   │ disputes a card / P2P transaction ("I didn't make this $480 charge")
   ▼
FINTECH PARTNER (e.g., debit card / wallet app)                   SPONSOR BANK (holds the charter)
 Support desk: Zendesk / Salesforce Service Cloud / Intercom        2nd-line Compliance (testing & monitoring)
 Card processor / program manager: dispute & chargeback cases      Third-party / partner oversight
 Ledger: provisional credits, reversals                              BSA/AML, consumer compliance officers
 Consumer notices (email / in-app)                                   Board / risk committee reporting
   │                                                                   ▲
   │ monthly data files, evidence, issue responses                     │ exam findings / MRAs
   └──────────────────────────────►  JSM partner portal  ◄────────────┘   (OCC / FDIC / Fed / CFPB / state)
Consumer may also complain to the CFPB → CFPB Company Portal → company must respond (15 / 60 days)
```

### 2.2 Tool-set and how data reaches RegTrail

| Layer | Common real-world tools | RegTrail MVP | How data arrives |
|---|---|---|---|
| Dispute intake | **Zendesk**, Salesforce Service Cloud, Intercom | ✅ **Zendesk-style webhook** (Zendesk lets admins define the webhook's JSON body) + CSV | Inbound web trigger; attachment import |
| Dispute investigation and credits | Card processor / program-manager dispute exports; partner ledger | ✅ Dispute case export (CSV, documented column layout) | Partner uploads through the JSM portal (attachment) |
| Complaints | **CFPB Company Portal** export; partner complaint logs | ✅ Complaint export (CSV) | Attachment import |
| Partner oversight and requests | Email, SharePoint, spreadsheets; GRC/TPRM (Ncontracts, Archer) | ✅ **JSM partner portal** (partners as portal customers) | Forge APIs |
| Testing program, issues, MRAs | Spreadsheets, Archer, AuditBoard, Ncontracts | ✅ Jira (test, exception, issue and MRA work items) | Forge APIs |
| Policies, procedures, workpapers, committee reports | SharePoint, **Confluence** | ✅ Confluence | Forge APIs |
| Regulation text | eCFR, CFPB eRegulations | ✅ Rule packs cite the section and link to eCFR; text is not copied | Static in code |
| Chat | Slack, Teams | ↪ Through Atlassian's own integrations | No egress |

All third-party data is **inbound only** (attachments and web triggers). There is no `external.fetch`, and no consumer names or full account numbers are stored (section 6).

### 2.3 Golden path (demo story)

```
1. Fictional sponsor bank "Ridgeline Community Bank" oversees 3 fictional
   fintech partners: Kestrel Card (debit), Pinecone Wallet (P2P), Larkspur Pay.
2. Kestrel uploads its November dispute export + CFPB complaint export through
   the JSM partner portal (REQ "Monthly data – Nov 2026"). Zendesk disputes
   also stream in via web trigger.
3. RegTrail ingests 600 cases → Reg E rule pack evaluates EVERY case:
   10-business-day determination or provisional credit, 2-business-day
   provisional-credit notice, 45/90-day outer limit, 3-business-day results
   notice, 1-business-day correction. Business days come from the bank's
   configured calendar (Thanksgiving and Christmas matter).
4. Dispute Clock on case D-1042: "Provisional credit due by Tue Dec 1
   (10 business days; 12 CFR 1005.11(c)(2)(i)). Credited Thu Dec 3 → LATE."
5. Partner Oversight Hub: Kestrel's provisional-credit timeliness = 93.1%
   vs. 98% threshold → KRI breach → risk tier escalates.
6. Tester opens the Q4 Reg E test: automated attributes ran on 100% of cases;
   judgment attributes (e.g., adequacy of written explanation) are presented
   on a seeded sample of 25 for human review, with the procedure page beside it.
7. Exceptions roll up into issue ISS-7 "Late provisional credit – Kestrel".
   RegTrail computes lookback scope: 41 affected cases, $18,240 total,
   Sep–Nov. Remediation tasks go to Kestrel via the portal.
8. ISS-7 is linked to prior exam finding MRA-3 (same root cause last year)
   → flagged as REPEAT → escalation note for the compliance committee.
9. Confluence: Q4 Reg E test workpaper + committee report generated, with
   population hash, sample seed, rule-pack version and citations.
```

### 2.4 Failure paths (meaningful failures)

| # | Real-world failure | RegTrail catches it as |
|---|---|---|
| F1 | Provisional credit given after 10 business days (holiday miscounted) | **RE2 late provisional credit**; the clock shows the holiday-adjusted date |
| F2 | Provisional credit given but the consumer wasn't told within 2 business days | **RE3 missing/late credit notice** |
| F3 | Investigation finished, but results sent after 3 business days | **RE4 late results notice** |
| F4 | Error found, but the account was corrected 3 days later | **RE5 late correction** |
| F5 | A new-account dispute was handled on standard timelines | **Rule selection**: new-account extended timelines applied; flags inconsistent case classification |
| F6 | Partner denied a dispute because the "60-day window" was counted from the transaction date, not the statement date | **RE1 coverage misapplied**: the window runs from when the statement was sent |
| F7 | CFPB complaint answered on day 19; final response on day 75 | **CP1 / CP2 late** |
| F8 | A CFPB complaint about a dispute whose case record shows no investigation | **Cross-source link**: complaint ↔ dispute; "complaint indicates unresolved dispute" |
| F9 | One partner's timeliness drops sharply in November | **KRI breach + trend alert** |
| F10 | This quarter's issue has the same root cause as last year's MRA | **Repeat finding** escalation |

---

## 3. The real-world problems RegTrail solves

| # | Pain point | Evidence | Strength |
|---|---|---|---|
| P1 | **Sponsor banks are being held responsible for partner compliance** | In 2024, US banking regulators issued a series of consent orders against banking-as-a-service sponsor banks over weak oversight of their fintech partners. Banking Dive: consent orders highlight failures to do due diligence and to monitor partner activity regularly. A May 2026 OCC consent order against a community bank with payments partners followed similar themes. | Strong, current |
| P2 | **Reg E dispute handling fails and triggers lookbacks** | One FDIC order (February 2024, FDIC-23-0038b) required a **4-year lookback** of the bank's handling of Regulation E disputes. | Strong |
| P3 | **Strict, business-day-based deadlines** that are easy to miscount | 12 CFR 1005.11(c): determine within 10 business days; report results within 3 business days; correct within 1 business day. The 45-day extension requires provisional credit within 10 business days and notice within 2 business days of crediting. | Strong (regulation text) |
| P4 | **Complaint deadlines**: 15 days to respond, up to 60 for a final response; late responses can be referred to supervision | CFPB company process page; NMP summary of the Company Portal Manual | Strong |
| P5 | **Testing still runs on spreadsheets and samples**; full-population testing is out of reach manually | ABA Banking Journal: testing a sample is the only option for most teams; full-population testing removes unknown violations. Wolters Kluwer: some multi-billion-dollar institutions still use spreadsheets for regulatory compliance. ABA: risk testing "at its most primitive" is Excel line items. | Strong |
| P6 | **Fragmented compliance tooling**: testing, issues and risk assessments on separate platforms | PwC FS Viewpoint: risk programs use separate platforms for assessments, issue tracking and testing | Practitioner |
| P7 | **Examiners expect defensible sampling** | OCC Comptroller's Handbook, *Sampling Methodologies* (judgmental vs. statistical attribute sampling) | Strong (regulator guidance) |
| P8 | **Independent testing and MRA validation** must show issues were fixed and stay fixed | ACAMS Today on independent testing vs. MRA validation; FFIEC BSA/AML manual on independent testing | Strong |

### Positioning
- **GRC/TPRM tools (Ncontracts, Archer, AuditBoard)** hold risk registers and vendor files. They don't evaluate partner case data against statutory clocks. RegTrail does the **testing on the data**, then hands issues to Jira and committee reports to Confluence, where bank and partner teams already work.
- **Partner-side case tools (Zendesk, processor portals)** run the operation but don't test compliance. RegTrail is the **independent second-line view** across all partners.
- **Full-population testing vendors** exist. RegTrail's edge is **inside the Atlassian workspace both organizations share**: issues, MRAs, procedures and partner communication live in the same graph as the test results.

---

## 4. Product surfaces

| # | Surface | Forge module | Users | What it does |
|---|---|---|---|---|
| S1 | **Partner Oversight Hub** | `jira:globalPage` (Custom UI) | CCO, partner oversight | Per-partner KRIs (Reg E timeliness by rule, complaint timeliness, open issues, overdue submissions), trends, thresholds, risk tier, drill-down to cases |
| S2 | **Dispute Clock** | `jira:issuePanel` on dispute cases (+ the same view for imported cases) | Partner ops, tester | Timeline of every applicable deadline (holiday-adjusted), status, citation link, which rule variant applies and why |
| S3 | **Compliance Test workspace** | `jira:projectPage` (Custom UI) | 2nd-line tester | Test plan → script attributes (automated vs. judgment) → full-population results → seeded sample for judgment attributes with a workpaper form → conclusion |
| S4 | **Issue & MRA panel** | `jira:issuePanel` on Issue/MRA items | Compliance, partner, committee | Severity, root cause, linked exceptions, **lookback scope** (cases, amounts, period), remediation plan, validation test, repeat-finding link, exam commitment dates |
| S5 | **Partner portal** | JSM portal + request types (monthly data, evidence request, issue response) | Fintech partner | Upload data files; respond to issues; see due dates; submission validation result (schema + PII screen) |
| S6 | **Workpaper and committee report** | Confluence pages via REST | Tester, committee, examiners | Test workpaper (population hash, seed, rule-pack version, results, exceptions, citations); quarterly committee report |
| S7 | **Admin** | `jira:adminPage` | Compliance admin | Rule packs and versions, **business-day calendar** (institution-specific), thresholds, partner config, column mappings, Zendesk web-trigger secret, **Load demo scenario** |
| S8 | **Rovo agent "Compliance Tester"** + `rovo:skill` | `rovo:agent`, `action`, `rovo:skill` | Anyone | "Which partners breached Reg E provisional-credit timing in November?" · "Why did D-1042 fail? Cite the rule." · "Scope a lookback for ISS-7" · "What did we commit to examiners for MRA-3, and what's overdue?" · "Draft the Q4 Reg E test conclusion from results" (template, facts only) |
| S9 | **MCP tools** (read-only) | `rovo:mcp` | Bank's own AI tools, Claude/Cursor | `get_partner_kris`, `explain_case_result`, `list_open_issues`, `get_test_results` |

---

## 5. Rule packs (deterministic, cited, versioned)

### 5.1 Reg E error resolution: `regE-1005.11@v1`

| ID | Rule (simplified; the engine models the full variants) | Citation |
|---|---|---|
| RE1 | Notice is covered if received within 60 days after the statement first reflecting the error was sent (not the transaction date) | 12 CFR 1005.11(b)(1)(i) |
| RE2 | Determine whether an error occurred within 10 business days, **or** provisionally credit within 10 business days and finish within 45 days (longer periods for new accounts and certain transfer types; configurable per the regulation) | 1005.11(c)(1)–(3) |
| RE3 | Tell the consumer the amount and date of provisional credit within 2 business days after crediting | 1005.11(c)(2)(ii) |
| RE4 | Report results within 3 business days after completing the investigation | 1005.11(c)(1) |
| RE5 | Correct the error within 1 business day after determining it occurred | 1005.11(c)(1) |
| RE6 *(judgment, sampled)* | When no error is found: written explanation and notice of the right to request documents; required debit-of-provisional-credit notices | 1005.11(d) |

**Business days:** Reg E business days depend on the institution, so the calendar is **configurable per bank**. The demo uses Federal Reserve holidays as the default.

### 5.2 Complaints: `cfpb-complaints@v1`

| ID | Rule | Source |
|---|---|---|
| CP1 | Response within 15 calendar days of receipt | CFPB company process |
| CP2 | Final response within 60 calendar days when the first response was "in progress" | CFPB company process |
| CP3 | A complaint referencing a dispute is linked to the case; flag if the case is missing, late or closed without notice | Cross-source (RegTrail) |

### 5.3 Program-level checks

- **KRI thresholds** per partner and rule (e.g., ≥ 98% timeliness).
- **Trend alerts** (month-over-month change beyond X percentage points).
- **Repeat findings** (same rule plus the same root-cause code as a prior issue or MRA).
- **Overdue partner submissions.**
- **Overdue MRA commitments.**

Each evaluation is stored as `{ruleId, rulePackVersion, caseRef, status: pass | fail | n/a | needs-data, dueDate, actualDate, businessDaysUsed, reason, citation, evaluatedAt, snapshotHash}`. `needs-data` is a deliberate outcome: missing dates in a partner file are themselves a finding about data quality.

---

## 6. Architecture

```
FINTECH PARTNER TOOLS (inbound only)                     ATLASSIAN
Zendesk / Service Cloud webhook ──► Forge web trigger     JSM partner portal (partners = portal customers)
Processor dispute export (CSV) ──┐                        Jira: tests, exceptions, issues, MRAs
CFPB complaint export (CSV) ─────┼─► attached via JSM ──► Confluence: procedures, workpapers, committee reports
Partner ledger / credit file ────┘     portal request     Rovo (people, prior decisions, pages)
                                  ▼
   Validator: schema + column mapping + PII screen (reject full card/account numbers, names) → tokenized case records
                                  ▼
   Async queue (consumer, long-running) → Case linker (dispute ↔ complaint ↔ partner ↔ issue)
                                  ▼
   Rules engine (rule packs, business-day calendar) → evaluations
                                  ▼
   Forge SQL: cases (tokenized), evaluations, KRIs, samples; append-only hash-chained ledger
     ├─► KRI/trend engine → partner risk tier, alerts (Jira comments → Slack/Teams via Atlassian integrations)
     ├─► Testing engine → full-population attributes + seeded samples for judgment attributes
     ├─► Issue engine → issue creation, lookback scoping, repeat detection, MRA commitment tracking
     └─► (optional) graph:connector → Teamwork Graph objects (partner, issue, test) – no consumer data
                                  ▼
   S1–S7 UI · Confluence workpapers · Actions → rovo:agent + rovo:skill · rovo:mcp (read-only)
```

**Design rules**
1. **Rules-as-code**: pure `src/domain/`, no Forge imports, table-driven tests, every rule carries a citation and an effective-date version.
2. **Deterministic verdicts.** Rovo explains them and cites rule IDs and case refs; no Forge LLMs; nothing invented.
3. **Inbound only**, with no `external.fetch`.
4. **Data minimization.** Case refs and account IDs are tokenized by the partner or hashed on ingest. Store dates, amounts, rule-relevant flags (new account, transfer type), partner and status. Files with full card or account numbers or consumer names are **rejected** with a reason. Retention is configurable.
5. **Re-performable.** Each test stores the population definition, file hashes, row count, seed, rule-pack version and calendar version.
6. **Two-organization permissions.** Partners only see their own requests in the portal. Bank-only data (KRIs across partners, MRAs) stays in bank-only projects. Interactive reads use `asUser`.

**Teamwork Graph:** consume through Rovo (who owns what, prior decisions, procedures). Ingest *program-level* objects (partners, tests, issues) through `graph:connector` only if spike K5 passes. Never ingest consumer-level data into the graph.

---

## 7. Demo data (synthetic, realistic)

- **Ridgeline Community Bank** (fictional sponsor bank) with three fictional partners: **Kestrel Card** (debit card), **Pinecone Wallet** (P2P), **Larkspur Pay** (prepaid).
- **Files in `demo/`:**
  - `kestrel-disputes-nov2026.csv` (~600 cases);
  - `pinecone-disputes-nov2026.csv`;
  - `larkspur-disputes-nov2026.csv`;
  - `cfpb-complaints-q4.csv` (~80);
  - `zendesk-webhook-samples/*.json`;
  - `prior-issues-and-mras.csv`;
  - `calendar-frb-2026-2027.json`.
- **Seeded Atlassian records:**
  - JSM partner portal with three partner organizations and request types;
  - Jira projects COMPTEST and ISSUES;
  - Confluence pages "Reg E Dispute Procedure", "Complaint Handling Procedure", "Partner Oversight Policy";
  - prior-year MRA-3.
- **Planted failures F1–F10**, including holiday edge cases around **Thanksgiving (Nov 26, 2026)** and **Christmas (Dec 25, 2026)**.
- All data is **synthetic**. Tokenized IDs only; no names. Fixtures document their column layouts in `contracts/import-formats.md`.

---

## 8. Repository and ownership (parallel agents)

```
regtrail/
  manifest.yml                    # COORDINATOR ONLY (scope-locked)
  CLAUDE.md, STATUS.md, NEEDS-CHRIS.md, NEEDS-AGENTS.md
  contracts/                      # COORDINATOR ONLY: types.ts, sql-schema.sql, actions.json, import-formats.md, rulepack.schema.json
  src/domain/calendar/            # WP1 Business-day calendar
  src/domain/rules/regE/          # WP2 Reg E rule pack
  src/domain/rules/complaints/    # WP2
  src/domain/ingest/              # WP3 Parsers, column mapping, PII screen, tokenization, Zendesk normalizer
  src/domain/linker/              # WP3 dispute ↔ complaint ↔ partner ↔ issue
  src/domain/testing/             # WP4 Test plans, attributes, seeded sampling, KRIs, trends
  src/domain/issues/              # WP5 Issue creation, lookback scoping, repeat detection, MRA commitments
  src/domain/ledger/              # WP6 SQL repository, hash chain, async queue
  src/forge/                      # WP7 resolvers, web triggers, attachment reader, portal request handling, Confluence pages
  src/frontend/ + static/         # WP8 UI S1–S7
  src/forge/actions/, skills/     # WP9 Rovo agent, actions, skill (Reg E testing procedure), MCP; graph connector if K5
  demo/                           # WP10 synthetic data + seeder + planted failures
  docs/, .github/                 # WP11 docs, judge guide, Devpost draft, video script, CI
  test/<wp>/
```

---

## 9. Action plan: cloud agents vs. your local work

### 9.1 Split of responsibilities

| Cloud (coordinator + subagents) | Local / manual (only you) |
|---|---|
| All code, rule packs, tests (including business-day edge cases), fixtures, docs | Atlassian token, `forge login`, `forge site provision`, site checks |
| Unit + integration tests for golden path and F1–F10 on fixtures | Create the GitHub repo, connect it to the cloud project, add repo secrets yourself (optional dev deploy) |
| PRs, merges on green CI, nightly `STATUS.md` | Deploy / install / tunnel; click-test as tester, CCO and **partner (portal customer)** |
| Judge guide, Devpost draft, video script, diagrams | **Domain review**: read every rule in `src/domain/rules/**` against the regulation (your expertise; 1 h) |
| (Optional) GitHub Actions deploy to the **development** environment with secrets you added | MCP enablement; production deploy, Sharing, installation link; video; submission |

Never put tokens in prompts or files. Cloud sandboxes usually can't reach Atlassian, so deploys run locally or through GitHub Actions.

### 9.2 Today: Sun Dec 13 (local, ≈3–4 h): spikes and decision

```bash
forge login
forge site provision
forge create
cd regtrail
git init
git add .
git commit -m "Forge scaffold"
gh repo create jiaxingxue/regtrail --private --source . --push
```

| # | Spike | How | If NO |
|---|---|---|---|
| K1 | Parse a **600-row CSV attachment** from a JSM request inside an async consumer within Forge limits | Attach the file to a request; read it via REST; parse; batch-insert into Forge SQL; log timings | Cap rows per file; split files; process in chunks across events |
| K2 | **JSM portal with partner organizations**: customers in org A can't see org B's requests | Create 2 portal customers in 2 organizations; check visibility | Use one partner in the demo; describe multi-partner setup in docs |
| K3 | **Web trigger** accepts a Zendesk-style webhook and verifies a shared-secret signature | `curl` a signed JSON body; check `forge logs` | Attachments only; Zendesk becomes a documented option |
| K4 | `rovo:agent` + `action` + `rovo:mcp` end-to-end | Hello-world action in Rovo Chat and Claude Desktop | Keep the agent; drop MCP |
| K5 | `graph:connector` for program-level objects shows in Rovo | One object type (issue or partner) | Drop TWG; bonus = Best Agents |
| K6 | Forge SQL evaluation speed: 2,000 cases × 6 rules in one async event | Synthetic load; measure | Pre-aggregate KRIs; evaluate incrementally per file |

Then **lock the manifest and scopes** (Jira read/write, JSM incl. portal and organizations, Confluence write, attachments read, storage, `app.rovo` metadata) and record results in `docs/spikes.md`.

**Decision gate (end of today):** if K1 and K2 pass and you choose v6, build RegTrail. Otherwise fall back to v5 or v4.

### 9.3 Day-by-day

| Date | Cloud wave | Your local block |
|---|---|---|
| **Sun Dec 13** | **Wave 0:** `CLAUDE.md`, `contracts/`, Jest harness + Forge mocks, CI; start WP1, WP2, WP3, WP6, WP10 | Spikes, decision, manifest lock; start Wave 0 before bed |
| **Mon Dec 14** | **Wave 1:** finish calendar + rule packs + ingest; WP4 testing engine; WP5 issues; F1–F10 integration tests | **Domain review of rule packs (1 h)**; deploy; load demo scenario; upload a partner file through the portal |
| **Tue Dec 15** | **Wave 2:** WP7 backend; WP8 UI (S2 Dispute Clock and S1 Hub first, then S3, S4, S7); WP9 agent/skill/MCP; connector if K5 passed | Walk through as partner, tester and CCO; MCP test |
| **Wed Dec 16** | **Wave 3, hardening:** malformed files, missing dates (`needs-data`), PII rejection, time zones, holidays, duplicates, re-uploads, permission separation between partners | Second partner-user visibility test; non-Rovo site test |
| **Thu Dec 17** | **Wave 4, polish + docs** (feature freeze noon): states, "not legal advice" copy, icon, README, judge guide, diagram, Devpost draft, video script | Production deploy; Sharing; installation link on a clean site |
| **Fri Dec 18** | Fix-only | **Record the video** |
| **Sat Dec 19** | Fix-only; docs match the video | Edit, captions, **public YouTube upload**; Devpost draft |
| **Sun Dec 20** | Buffer | Installation-link regression |
| **Mon Dec 21** | — | **Submit by 5 pm PT** |
| Tue Dec 22 | — | Emergency only (deadline 12:00 pm PT) |

### 9.4 Work packages

| WP | Deliverable | Done when |
|---|---|---|
| WP1 Calendar | Business-day math with a configurable institution calendar (default FRB holidays 2026–2027), time-zone-safe | Table tests for weekends, Thanksgiving, Christmas, year-end, DST |
| WP2 Rule packs | `regE-1005.11@v1` (RE1–RE5 automated, RE6 judgment), `cfpb-complaints@v1` (CP1–CP3); each rule has citation, version, variants (new account, transfer type) | Every rule × pass/fail/n/a/needs-data tested; F1–F7 caught |
| WP3 Ingest + link | CSV parsing with column mapping, schema validation, PII screen + rejection, tokenization, Zendesk normalizer, dispute ↔ complaint linking | Bad files rejected with clear reasons; F8 linked |
| WP4 Testing | Test plans, attributes, full-population evaluation, seeded sampling for judgment attributes (OCC-style judgmental/statistical options, configurable), KRIs, trends | Same seed → same sample; F9 trend alert |
| WP5 Issues | Exception → issue grouping by rule + partner + root cause; lookback scoping (cases, amounts, period); repeat detection vs. prior issues/MRAs; MRA commitment due dates | F10 repeat flagged; ISS-7 scope numbers match fixtures |
| WP6 Ledger | SQL schema (no FKs), repository, hash chain, async queue, retention job | Tamper test; length validation; K6 numbers met |
| WP7 Backend | Resolvers, web trigger, attachment reader, portal request handlers, Confluence workpaper + committee report | Golden path end-to-end on mocks |
| WP8 UI | S1 Hub, S2 Dispute Clock, S3 Test workspace, S4 Issue/MRA panel, S7 Admin; loading/empty/error states; synthetic and "not legal advice" badges | All states reachable in the demo |
| WP9 Rovo/MCP | Agent prompt; actions `get-partner-kris`, `explain-case-result`, `scope-lookback`, `list-open-issues`, `get-mra-commitments`, `draft-test-conclusion` (template from facts); SKILL.md (Reg E testing procedure); MCP read-only subset | Schemas + tests; agent always cites rule IDs and case refs |
| WP10 Demo | Synthetic data for 3 partners, prior issues/MRAs, planted F1–F10, seeder | One click recreates the scenario |
| WP11 Docs/CI | README, judge guide, architecture diagram, Devpost draft, video script, CI | A judge reaches D-1042, ISS-7 and the Hub within 5 minutes |

### 9.5 Daily rhythm
Same as v4/v5. Morning: `STATUS.md` + `NEEDS-CHRIS.md`, deploy, test, write `NEEDS-AGENTS.md`. Evening: start the next wave.
v6 adds **one domain-review item per day**: check any rule-pack change against the regulation before it merges into a release. The coordinator labels such PRs `needs-domain-review` and waits for your approval.

---

## 10. Coordinator prompt (paste as one message)

> You are the coordinator for **RegTrail**, an Atlassian Forge app for Codegeist 2026 (deadline Tue Dec 22, 12:00 pm PT; feature freeze Thu Dec 17 noon PT). Read `docs/regtrail-design-v6.md` and `docs/spikes.md` first. They are the source of truth.
>
> **Product:** RegTrail is a rules-as-code compliance testing and monitoring app for a sponsor bank and its fintech partners. Partners submit dispute and complaint data through a JSM portal (CSV attachments) and via a Zendesk-style web trigger. RegTrail evaluates 100% of cases against versioned, cited rule packs (Reg E error resolution 12 CFR 1005.11: RE1–RE6; CFPB complaint timeliness: CP1–CP3) using an institution-configurable business-day calendar. It computes partner KRIs and trends, runs compliance tests (automated attributes on the full population, seeded samples for judgment attributes), groups exceptions into issues with lookback scoping and repeat detection against prior MRAs, writes Confluence workpapers and committee reports, and exposes a Rovo agent, skill and read-only MCP tools. Data is inbound only (no egress) and minimized (tokenized IDs; files with names or full account/card numbers are rejected).
>
> **Your job:**
> 1. First run: create `CLAUDE.md` (rules below), `contracts/` (`types.ts`, `sql-schema.sql`, `actions.json`, `import-formats.md`, `rulepack.schema.json`), a TypeScript + Jest harness with mocks for `@forge/api`, `@forge/sql` and `@forge/kvs`, and `.github/workflows/ci.yml`.
> 2. Assign WP1–WP11 (section 9.4) to parallel subagents, one branch each, writing only inside their owner directories (section 8). Start WP1, WP2, WP3, WP6 and WP10; then WP4 and WP5; then WP7, WP8 and WP9; graph connector only if `docs/spikes.md` says K5 passed.
> 3. Merge only on green CI with the WP's "done when" met. **Any PR touching `src/domain/rules/**` or `src/domain/calendar/**` gets the label `needs-domain-review`, is listed in `NEEDS-CHRIS.md`, and is not merged until Chris approves.**
> 4. After each merge wave, run the golden path and F1–F10 as integration tests on fixtures.
> 5. Before stopping: update `STATUS.md` and `NEEDS-CHRIS.md`. On each new run, process `NEEDS-AGENTS.md` first.
>
> **Rules for every agent (`CLAUDE.md`):**
> - Don't change `manifest.yml` permissions or scopes, and don't add `permissions.external.fetch`; request changes in `NEEDS-CHRIS.md`.
> - No secrets, tokens or real personal data. Demo data is the fictional Ridgeline Community Bank with partners Kestrel Card, Pinecone Wallet and Larkspur Pay, tagged synthetic. No consumer names; tokenized IDs only.
> - `src/domain/**` must not import `@forge/*`.
> - Every rule has an ID, a version, an effective date and a citation to the regulation section (link to eCFR; don't paste regulation text beyond a short reference). If a rule's interpretation is uncertain, make it configurable and note it in `NEEDS-CHRIS.md`; don't guess.
> - All verdicts are deterministic and unit-tested, including business-day edge cases. Agent and template text cites rule IDs and case refs and never invents facts.
> - Show "Not legal advice: validate rule packs with your compliance team" in Admin, workpapers and the README.
> - Interactive reads use `asUser()`. Partners must never see other partners' data. Validate lengths before SQL writes; one statement per query; no foreign keys.
> - Small PRs with what changed and how it was tested.

---

## 11. Demo video (≤ 4:30)

| Time | Segment |
|---|---|
| 0:00–0:30 | **Human hook:** "Maya reports a $480 charge she didn't make. Federal law (Regulation E) gives her bank 10 business days to decide or give her money back while it investigates. But Maya's bank is really a fintech app, and the bank holding the charter can't see the fintech's support desk." Then the context: in 2024, regulators issued a series of consent orders against BaaS sponsor banks, and one FDIC order (FDIC-23-0038b, February 2024) required a 4-year lookback of Reg E disputes. |
| 0:30–0:50 | Who: sponsor-bank compliance tester and CCO, fintech partner ops. Tools: Zendesk, processor exports, CFPB portal, spreadsheets. Your background in bank compliance. |
| 0:50–1:20 | Partner uploads November data through the JSM portal; a Zendesk dispute streams in live; a file with full card numbers is rejected (data minimization) |
| 1:20–2:05 | **Dispute Clock** on D-1042: deadlines adjusted for Thanksgiving, citation, LATE; then F6 (60-day window counted from the wrong date) |
| 2:05–2:40 | **Partner Oversight Hub:** Kestrel's KRI breach and trend; risk tier escalates |
| 2:40–3:15 | **Compliance test:** 100% automated attributes + seeded sample for judgment attributes; exceptions → **ISS-7** with lookback scope (41 cases, $18,240); repeat of **MRA-3** flagged |
| 3:15–3:50 | **Rovo + MCP** (name the modules): "Which partners breached provisional-credit timing in November?", "Why did D-1042 fail? Cite the rule."; the same tool from Claude Desktop |
| 3:50–4:15 | Confluence workpaper: population hash, seed, rule-pack version, citations; "not legal advice" note |
| 4:15–4:30 | How it's built: rules-as-code, inbound-only, Forge SQL ledger, no egress, tokenized data |

---

## 12. Submission checklist

- [ ] Production deploy matches the video; Sharing on; installation link tested on a clean site
- [ ] Judge guide: install on Jira + JSM + Confluence → Admin → **Load demo scenario** → open the Hub, D-1042, ISS-7, the Q4 test; how to add a partner portal customer; Rovo; MCP
- [ ] Public YouTube video under 5 minutes, naming the Forge modules and bonus features
- [ ] Category: Specialized Industries (finance); bonus write-ups; "meets technology requirement" with the manifest module list
- [ ] All data synthetic and fictional; "not legal advice" visible; regulation cited by section and link (not reproduced)
- [ ] Repo with README, diagram, rule-pack docs, tests, `docs/spikes.md`

## 13. Risk register

| Risk | Mitigation |
|---|---|
| Rule misinterpretation | Citations, configurable variants, daily domain review, "not legal advice", rule-pack versioning |
| Judges don't know Reg E | Human hook; the Dispute Clock makes the law visual; plain-language rule names |
| Surface area | MVP = ingest + Reg E RE1–RE5 + CP1–CP2 + Dispute Clock + Hub + one test + issue with lookback + agent. Cut order: RE6 judgment sampling UI → CP3 linking → TWG connector → committee report → MCP → Zendesk web trigger (keep CSV) |
| PII concerns | Tokenized IDs, rejection of sensitive files, no names, retention, partner isolation; say so in the video |
| Partner isolation fails (K2) | Single-partner demo; multi-partner documented |
| Forge limits on large files (K1/K6) | Chunked async processing; per-file caps; incremental KRIs |
| Judges' site lacks Rovo | Core UI works without Rovo; guide points to `forge site provision` |

## 14. Reuse across v4 / v5 / v6

These pieces are shared: the hash-chained ledger, async queue patterns, seeded sampling, Confluence page generator, attachment import and PII screen (v5), agent/MCP action scaffolding, `CLAUDE.md` rules, CI, and the cloud/local rhythm.

Post-hackathon, the three could become one **"Trail" platform** with rule packs for change management (v4), audit requests and access (v5) and consumer regulations (v6).

---

## Sources (new for v6)

- 12 CFR 1005.11, Procedures for resolving errors (Cornell LII): https://www.law.cornell.edu/cfr/text/12/1005.11
- 12 CFR 1005.11 (eCFR): https://www.ecfr.gov/current/title-12/chapter-X/part-1005/subpart-A/section-1005.11
- CFPB, company complaint process (15 / 60 days): https://www.consumerfinance.gov/compliance/consumer-complaint-program/company-process/
- National Mortgage Professional, CFPB Company Portal (late responses may be referred): https://nationalmortgageprofessional.com/news/25538/regulatory-compliance-outlook-cfpbs-company-portal-consumer-complaints
- Shumaker, bank-fintech liability allocation in BaaS: https://www.shumaker.com/?p=18355
- Banking Dive, BaaS enforcement tracker: https://www.bankingdive.com/news/bank-fintech-partnership-enforcement-actions-baas-tracker/729121/
- Consumer Finance Monitor, FDIC consent orders incl. FDIC-23-0038b (February 2024) and its Reg E 4-year lookback: https://www.consumerfinancemonitor.com/?p=41645
- JD Supra / Bradley, OCC April 2026 consent order and community bank fintech partnerships: https://www.jdsupra.com:443/legalnews/the-occ-s-recent-consent-order-is-a-9422725/
- ABA Banking Journal, full-population testing: https://bankingjournal.aba.com/?p=45954
- ABA Banking Journal, automation and AI in risk and compliance testing: https://bankingjournal.aba.com/2020/09/automation-and-ai-solutions-in-risk-and-compliance-testing/
- Wolters Kluwer, the spreadsheet era of tracking compliance is ending: https://www.wolterskluwer.com/en/expert-insights/the-spreadsheet-era-of-tracking-compliance-is-ending
- PwC, managing compliance and operational risk: https://www.pwc.com/en_US/us/financial-services/publications/viewpoints/assets/pwc-compliance-operational-risk-management.pdf
- OCC Comptroller's Handbook, Sampling Methodologies: https://www.occ.gov/publications-and-resources/publications/comptrollers-handbook/files/sampling-methodologies/pub-ch-sampling-methodologies.pdf
- ACAMS Today, independent testing vs. MRA validation: https://www.acamstoday.org/?p=20902
- FFIEC BSA/AML Manual, independent testing: https://bsaaml.ffiec.gov/manual/AssessingTheBSAAMLComplianceProgram/03
