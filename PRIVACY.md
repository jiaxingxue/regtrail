# RegTrail privacy notice

> Not legal advice: validate rule packs with your compliance team. This notice describes how the RegTrail app handles data; it is not a compliance opinion.

RegTrail is a Forge app for Jira and Confluence with a remote backend, the **RegTrail gateway**.

## What is stored outside Atlassian
The gateway runs on **Fly.io in the US** (San Jose region). Its SQLite database holds the following, kept separately for each Atlassian site (by `cloudId`):
- **Run results:** rule outcomes, pass rates and KRIs, exception lists with tokenized case references (for example `KST-2b8c44`), and hashes such as the population and result hashes.
- **Decisions** recorded on work items (type, value, rationale, time).
- The **hash-chained audit ledger** of runs, decisions, runner registrations and installs.
- The **site's RegTrail settings** (Confluence space, thresholds, calendar, time zone).
- The **requests made to the RegTrail agents:** the request text (for example "test RE2 for Kestrel"), the work-item key, and the session state.
- Links to the work items RegTrail creates, and the frozen audit samples (tokenized references only).

## Personal data
- **Atlassian account IDs:** the gateway stores the account IDs of users who record decisions, trigger runs or agent sessions, or install the app. This is the audit trail.
- **Display names:** names shown in RegTrail (for example owners in the Context Pack) are read from Jira when the page is shown. They are not stored on the gateway.
- **No other personal data** of Atlassian users is collected.

## Consumer data
- **Demo:** the bundled demo uses **synthetic, fictional data only** (Ridgeline Community Bank and its partners Kestrel Card, Pinecone Wallet and Larkspur Pay).
- **Your own runner:** with a runner on your infrastructure, consumer data stays on that runner. Only signed results are sent to the gateway: aggregates, rule outcomes, tokenized references and hashes. Names, card or account numbers and contact details of consumers are never sent.

## Credentials
- **Atlassian tokens:** RegTrail stores no Atlassian credentials. It uses the Forge-issued tokens that come with each request, only for that request, and never writes them to the database or logs.
- **Runner keys:** a runner authenticates with a key derived from a server secret, and that key is not stored in the database. Registration tokens are stored only as hashes.

## Retention and deletion
- **How long:** data is kept while the app is installed on the site, and until the site uninstalls the app or asks for deletion.
- **On uninstall:** the gateway marks the site uninstalled and revokes its runners.
- **To ask for deletion:** open an issue at https://github.com/jiaxingxue/regtrail/issues. Include the site URL, and do not include personal or consumer data. All of that site's records on the gateway are then deleted, including its ledger.

## Contact
Please use GitHub Issues: https://github.com/jiaxingxue/regtrail/issues.
