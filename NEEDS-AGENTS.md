# NEEDS-AGENTS

_Chris adds findings from manual testing here. Coordinator processes these first on each run._

## Dec 15, 00:40 PT — K7 result (built-in agent assignable): PASS with one bug
- Studio → Agents → RegTrail Assistant → Surfaces → **Work items** toggle is ON (Rovo Chat, Editor, Automation also activated). This is a Studio setting, not in the manifest → **add this step to the judge guide**.
- Created RT-2 "Test RE2 provisional credit for Kestrel since Dec 1", assigned to **RegTrail Assistant** → agent session asked to confirm action "Run compliance test" (Work item key: RT-2, Request: the summary) → Confirm → action ran: forge logs `gateway response {"ok":true,"runId":"R-6457","receivedPath":"/api/run","comment":{"status":201},"apiBaseUrlSeen":true}`; public comment posted by app user "RegTrail".
- **BUG to fix in WP6:** after the action succeeded, the agent session ended as **"RegTrail Assistant is paused — I couldn't finish working because of a technical problem on my end."** No error in forge logs. Likely cause: spike action returned a plain string; make actions return a small structured object (e.g., `{ runId, status, message }`), keep payloads small, and give the agent prompt explicit instructions for the work-item (assignment) mode: call run-test once with the work item key + summary, then reply with the run ID and stop. Re-test on a fresh work item.
- Also: Rovo shows a built-in Confirm/Cancel step for TRIGGER actions → keep (human-in-the-loop), mention it in the demo.
