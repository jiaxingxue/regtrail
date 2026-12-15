// RegTrail runner — SPIKE version (K11).
// Connects OUTBOUND to the gateway, picks up a job, runs a tiny check on a LOCAL CSV,
// and sends back only a summary. The CSV never leaves this machine.
// Config is read from runner.config.json (so you don't need to set environment variables).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'runner.config.json'), 'utf8'));
const { gatewayUrl, runnerKey, runnerName = 'Kestrel runner (laptop)', attestation = 'partner-attested', dataFile = 'data/kestrel-disputes-sample.csv' } = cfg;

function readCsv(file) {
  const [header, ...lines] = fs.readFileSync(path.join(here, file), 'utf8').trim().split(/\r?\n/);
  const cols = header.split(',');
  return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [cols[i], v])));
}

function runCheck() {
  // Spike check: provisional credit later than 10 business days (precomputed column in the sample).
  const rows = readCsv(dataFile);
  const late = rows.filter((r) => Number(r.business_days_to_provisional_credit) > 10);
  return `${rows.length} synthetic cases scanned locally; ${late.length} with provisional credit later than 10 business days (RE2). Case tokens: ${late.map((r) => r.case_token).join(', ') || 'none'}.`;
}

async function loop() {
  console.log(`${runnerName} polling ${gatewayUrl} …`);
  for (;;) {
    try {
      const r = await fetch(`${gatewayUrl}/runner/poll`, { headers: { 'x-runner-key': runnerKey } });
      if (r.status === 200) {
        const { job } = await r.json();
        console.log('job received:', job.jobId, job.scope);
        const summary = runCheck();
        const post = await fetch(`${gatewayUrl}/runner/result`, {
          method: 'POST',
          headers: { 'x-runner-key': runnerKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId: job.jobId, runnerName, attestation, summary }),
        });
        console.log('result sent:', post.status, summary);
      } else if (r.status !== 204) {
        console.warn('poll status', r.status);
        await new Promise((res) => setTimeout(res, 5000));
      }
    } catch (e) {
      console.warn('poll error', e.message);
      await new Promise((res) => setTimeout(res, 5000));
    }
  }
}

loop();
