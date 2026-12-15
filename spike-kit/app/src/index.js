// RegTrail — SPIKE Forge functions.
// run-test action (used by the built-in Rovo agent): calls the gateway with invokeRemote (K10 / L2 path).
import { invokeRemote } from '@forge/api';

export async function runTest(payload, context) {
  const request = payload?.request || 'spike test';
  const issueKey = payload?.issueKey || payload?.context?.jira?.issueKey || null;

  // First argument is the REMOTE key from manifest.yml (remotes[].key).
  const res = await invokeRemote('gateway', {
    path: '/api/run',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: request, issueKey }),
  });

  if (!res.ok) {
    console.error('invokeRemote failed', res.status);
    return `The RegTrail gateway returned ${res.status}. Check the gateway logs.`;
  }
  const body = await res.json();
  console.log('gateway response', JSON.stringify(body));
  return `Run ${body.runId} queued on the RegTrail gateway${issueKey ? ` for ${issueKey}` : ''}.`;
}
