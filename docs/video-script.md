# RegTrail demo video script (final cut, 4:45)

**Published:** https://youtu.be/yn98Gru6jOQ (public, 4:45). This script matches the final cut: a spoken intro on the title card, then segments 1–11. The narration uses an ElevenLabs AI voice reading this script.

Adapted from design v8 §11 to what ships. Recorded on the production site **one-atlas-kcud** (production app 2.0.0). What the recording changed on that site is logged in [build-log/STATUS.md](build-log/STATUS.md) ("Demo video recorded"). Recording plan: 1080p on the demo site, with the demo scenario loaded, browser zoom 110%, and notifications off. All on-screen data is synthetic and fictional; keep the **Synthetic demo data** lozenge visible in the Hub shots.

## Pre-recording checklist (production site one-atlas-kcud, as used for the final cut)

**Work items**
- **ISS-7 is RT-12** and **MRA-3 is RT-13** on this site. The Admin table shows the mapping.
- **RT-9** (the Kestrel RE2 Test Request) is already In Review, with old comments. Before segment 4, either move it back to **To Do** and unassign it, or create a **fresh Test Request** with the same summary. A fresh one is cleaner on camera.
- Create one more fresh Test Request for the Assistant assignment in segment 9.

**Rovo**
- Start **new Rovo chats**: old sessions from the development app don't carry over.
- Pick **RegTrail Assistant (Jira)**; Rovo lists the agents twice.
- Check that Studio → Agents → RegTrail Assistant (Jira) → ⋯ → Edit agent → Surfaces → **Work items** is ON.

**During the recording**
- Answer the agent's questions with **➤** (or Enter) in the session box. "Refine in Chat" starts over without sending your text.
- **Refresh the work item after each run**: comments and some card states only appear after a refresh.
- Keep the **Synthetic demo data** badge visible in the Hub shots.
- Don't click Load demo scenario again on this site: the items already exist.

**Laptop runner (segment 8)**
- The old laptop runner was revoked and the runner key rotated, so it needs a **new registration token** from RegTrail Admin → Runners (attestation **bank-executed**).
- Register just before segment 8 (see [runner-guide.md](runner-guide.md)), and cut the registration out of the video.
- While it is registered, every Kestrel job goes to it, and its file holds only November 2026. So record segment 6 (the 4-year lookback) **before** you register it, and revoke it after segment 8.

**Numbers**
- KRI values, radar counts and tiers come from the synthetic live feed and change as cases mature. Read them on the day and match the voice-over to the screen.

**Work items used in the final cut:** RT-35 (fresh Kestrel RE2 Test Request, segment 4), RT-12 = ISS-7 (lookback and Context Pack, segments 6–7), RT-36 (fresh Pinecone RE2 Test Request, run by RegTrail Assistant, segment 9).

| # | Planned time | Shot (screen) | Voice-over |
|---|---|---|---|
| Intro | (added in the final cut) | Title card: "RegTrail: Test where the data lives. Decide with full context." | "RegTrail. Test where the data lives, and decide with full context." |
| 1 | 0:00–0:20 | Dispute timeline graphic: notice received → 10 business days → Thanksgiving in the middle | "Maya disputes a $480 debit-card charge. Under Regulation E the bank has 10 business days to resolve it or give provisional credit, and Thanksgiving is in the way. The fintech handles the dispute, but the sponsor bank holding the charter answers for it. Regulators have issued consent orders against sponsor banks for exactly this, some with four-year lookbacks." |
| 2 | 0:20–0:35 | Diagram: partner data in the bank's warehouse → spreadsheet → quarterly sample; then RegTrail's runner beside the data | "Today, testers pull extracts into spreadsheets once a quarter. RegTrail turns that around: it tests where the data lives, any time anyone asks, and only results come back." |
| 3 | 0:35–1:05 | **Hub → Deadline Radar.** Zoom on the partner rows: counts of open cases due within 2 business days with the required action missing, tokenized refs and due dates ("due today" for 0) | "This is the Deadline Radar. Read the counts on the day, for example: *N* Pinecone disputes reach their provisional-credit deadline within two business days, and no credit has been posted. None of them is late yet. **Testing after the fact finds violations; the radar prevents them.** Each partner gets one Radar work item a day, with tokenized references only." |
| 4 | 1:05–1:50 | **Assign** RT-35, "Test RE2 provisional credit – Kestrel – Nov 2026", to **RegTrail Test Runner** → Assignee shows "RegTrail Test Runner with Chris" → Agent sessions panel working → public comment → status **In Review** | "A tester creates a Test Request and assigns it to the RegTrail Test Runner, a remote agent connected over A2A. It runs the cited rule pack on every November Kestrel dispute. The result is in the session and as a public comment: 93.1 percent against a 98 percent threshold, 12 CFR 1005.11 linked to eCFR, tokenized exceptions, run ID, rule-pack version and result hash. The item moves to In Review for a human to conclude." |
| 5 | 1:50–2:15 | Comment `@RegTrail Test Runner test RE2 since Dec 1` → session asks "Which partner? Kestrel / Pinecone / Larkspur / All" → reply **Kestrel** → result | "Ask with a mention. If the request is ambiguous, it doesn't guess. It asks, with explicit options. One click, and it continues." |
| 6 | 2:15–2:40 | **Hub → Partner KRIs + trend:** the tiers with their basis (Kestrel **high**), Pinecone's trend alert (Oct about 99% → Nov about 90%), the KRI table with Breach and **Insufficient volume** (a KRI with fewer than 10 cases, e.g. "88.9% (n=9, insufficient volume)"), and RE6 as a frozen sample: "2026-11 sample: 25 of *N* cases across partners (seed …), *K* from Kestrel Card, pending reviewer" with threshold "—". Then open **ISS-7 (RT-12)** and assign it to **RegTrail Test Runner**: it runs **without asking**, under the approved lookback scope **2022-09-01 to 2026-12-15** → "RegTrail lookback (remediation scope): 249 affected cases · $66,048.69 · 2022-09-01 to 2026-12-15", affected cases by year, tokenized refs | "Every day RegTrail monitors the full population. Pinecone's timeliness dropped from 99 to 90 percent in a month, and Kestrel is in breach. A KRI with too few cases is never called a breach, and the sampled rule is a frozen audit sample a reviewer tests by hand, never a pass rate. The lookback scope on this issue was approved earlier, so the agent runs exactly that period, September 2022 to mid-December 2026, and sizes the remediation by year." |
| 7 | 2:40–3:05 | ISS-7 issue panel **Context Pack**: Kestrel **high** with its basis, the **Escalation** box (the answer and its conditions: repeat finding of MRA-3, high risk tier, open MRA on RE2, consumer impact on RE2, and the lookback on record), the watch line **"Becomes critical if MRA-3 (RT-13) isn't remediated by 2027-01-31"**, the **Repeat finding** lozenge → MRA-3, the Confluence "Reg E Dispute Procedure", owners, prior runs. Severity High is already recorded (Current state) → click **Escalate to Committee** with a rationale → "Decision recorded … (ledger …)" | "At decision time, the issue panel shows the full context: the rule and citation, the procedure in Confluence, owners, and a repeat-finding flag. It's the same rule and root cause as last year's exam finding. The escalation answer is deterministic, with the conditions that triggered it. If that finding isn't remediated by January 31st, Kestrel becomes critical. Severity is already set to high, so we escalate to the Committee, and the decision goes to a hash-chained ledger." |
| 8 | 3:05–3:30 | **Laptop runner moment.** Split screen: PowerShell on the laptop running `node packages/runner/dist/src/cli.js start …` → Admin shows **Bank laptop – Kestrel** online, attestation **bank-executed** → comment `@RegTrail Test Runner test RE2 for Kestrel last month` → the runner window logs the job → the comment shows the runner **Bank laptop – Kestrel** and **bank-executed** | "Now the test runs on a machine the bank controls, next to the data. The runner connects outbound only, reads its own file and returns a signed result. Jira shows who executed it: bank-executed. A partner can run the same runner and its results are labelled partner-attested. The consumer data never left the machine." |
| 9 | 3:30–3:55 | **RegTrail Assistant.** Rovo Chat (new chat) → agent switcher → **RegTrail Assistant (Jira)** → "Should we escalate Pinecone?" → the deterministic answer, e.g. "Yes, escalate (consumer impact on RE2) and scope a lookback.", with its conditions and the quoted figures. Then assign the fresh Test Request RT-36 (Pinecone RE2) to **RegTrail Assistant** → **Confirm** "Run compliance test" → run ID → comment | "The second agent is the built-in RegTrail Assistant, with eight actions. Ask whether to escalate Pinecone: the answer and its conditions come from the same deterministic rules the panel uses, with no LLM deciding. Assign it a work item too. Rovo asks you to confirm before it runs anything, so a human stays in the loop." |
| 10 | 3:55–4:12 | **Trust.** Zoom on a comment footer: run ID, rule-pack version, calendar, runner, attestation, result hash, "Not legal advice" | "Every run records the rule-pack and calendar versions, the data watermark, a population hash and the runner's attestation. The result hash covers the computation at a given as-of, so re-performing the same scope at the same as-of reproduces it. Only aggregates and tokenized references ever leave the data owner." |
| 11 | 4:12–4:30 | Architecture diagram (from [architecture.md](architecture.md)), then the end card with the tagline and "Best Agents (Rovo / Assignable)" | "Built on Forge: a `rovo:agentConnector` over A2A with push notifications, and a Rovo agent with actions, both assignable; scheduled triggers for monitoring and the radar; a shared rules package; and a hosted gateway that persists every task. RegTrail: test where the data lives, decide with full context." |

End card text: "All data shown is synthetic and fictional. Not legal advice: validate rule packs with your compliance team."

**Timing:** the plan was 11 segments in 4:30; the final cut, with the spoken intro, runs **4:45**, under the 5-minute limit. The per-segment times above are the plan, not the exact cut.

**Numbers on screen** (93.1%, 98%, 99% → 90%, radar counts, lookback totals, sample sizes) come from the synthetic dataset and the live feed. Read the actual values on recording day and adjust the voice-over to match. In the final cut, the ISS-7 lookback (RT-12) showed 249 affected cases and $66,048.69.
