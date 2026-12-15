// RegTrail gateway — SPIKE version (K8 remote agent, K10 invokeRemote, K11 outbound runner).
// Purpose: prove the plumbing and RECORD the real A2A payloads Jira sends, so the full
// gateway can be built against real fixtures. Not production code.
import express from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PORT || 8080);
const APP_ID = process.env.FORGE_APP_ID || '';          // ari:cloud:ecosystem::app/<uuid> (app.id from manifest)
const RUNNER_KEY = process.env.RUNNER_KEY || '';        // shared secret for the laptop runner (spike only)
const DEBUG_KEY = process.env.DEBUG_KEY || '';          // protects /debug/* endpoints
const DATA_DIR = process.env.DATA_DIR || './data';
const GETTASK_WRAP = process.env.GETTASK_WRAP === 'true'; // return {task} instead of task for GetTask
const SKIP_FIT = process.env.SKIP_FIT_VERIFY === 'true';  // NEVER set in deployed envs; local testing only

const JWKS = createRemoteJWKSet(new URL('https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json'));
const FIX_DIR = path.join(DATA_DIR, 'fixtures');
fs.mkdirSync(FIX_DIR, { recursive: true });

const tasks = new Map();        // taskId -> task (in memory; spike)
const taskSecrets = new Map();  // taskId -> { userToken, systemToken, apiBaseUrl, push } (never persisted)
const jobs = [];                // pending runner jobs
const jobResults = new Map();   // jobId -> result
const installations = loadJson('installations.json', {});

const app = express();
app.use(express.json({ limit: '2mb' }));

// ---------- helpers ----------
function loadJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); } catch { return fallback; }
}
function saveJson(name, value) {
  fs.writeFileSync(path.join(DATA_DIR, name), JSON.stringify(value, null, 2));
}
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

function redactHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    const secret = /authorization|x-forge-oauth|cookie|x-runner-key/i.test(k);
    out[k] = secret ? `<redacted:${String(v).length} chars>` : v;
  }
  return out;
}

function capture(kind, req, extra = {}) {
  const file = `${Date.now()}-${kind}.json`;
  const record = {
    capturedAt: now(),
    kind,
    path: req.path,
    method: req.method,
    headers: redactHeaders(req.headers),
    fitClaims: req.fit ? summarizeFit(req.fit) : undefined,
    body: req.body,
    ...extra,
  };
  try { fs.writeFileSync(path.join(FIX_DIR, file), JSON.stringify(record, null, 2)); } catch (e) { console.error('capture failed', e.message); }
}

function summarizeFit(p) {
  // Non-secret claims only, to learn the FIT shape.
  return {
    iss: p.iss, aud: p.aud, exp: p.exp,
    app: p.app ? { id: p.app.id, version: p.app.version, installationId: p.app.installationId, apiBaseUrl: p.app.apiBaseUrl, environment: p.app.environment, module: p.app.module } : undefined,
    context: p.context,
    principal: p.principal,
    topLevelKeys: Object.keys(p),
  };
}

async function verifyFit(req, res, next) {
  if (SKIP_FIT) { req.fit = { skipped: true }; return next(); }
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token || !APP_ID) return res.status(401).json({ error: 'missing FIT or FORGE_APP_ID not configured' });
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: 'forge/invocation-token', audience: APP_ID, clockTolerance: 10 });
    req.fit = payload;
    return next();
  } catch (e) {
    console.warn('FIT verification failed:', e.code || e.message);
    return res.status(401).json({ error: 'invalid FIT' });
  }
}

function apiBaseUrlFrom(fit) {
  return fit?.app?.apiBaseUrl || fit?.apiBaseUrl || fit?.context?.apiBaseUrl || null;
}

function findIssueKey(obj) {
  // Defensive: we don't yet know the exact field name, so search the data part.
  const re = /^[A-Z][A-Z0-9_]+-\d+$/;
  const stack = [obj];
  while (stack.length) {
    const cur = stack.pop();
    if (cur && typeof cur === 'object') {
      for (const [k, v] of Object.entries(cur)) {
        if (typeof v === 'string' && re.test(v) && /key/i.test(k)) return v;
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
  return null;
}

async function postJiraComment(apiBaseUrl, token, issueKey, text) {
  if (!apiBaseUrl || !token || !issueKey) return { skipped: true };
  const body = {
    body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
  };
  const r = await fetch(`${apiBaseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status };
}

async function pushCallback(secrets, task) {
  const push = secrets?.push;
  if (!push?.url) return { skipped: true };
  const token = secrets.userToken || secrets.systemToken;
  const payload = { statusUpdate: { taskId: task.id, contextId: task.contextId, status: { state: task.status.state, timestamp: now() } } };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = await fetch(push.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    console.log(`push callback attempt ${attempt}: ${r.status}`);
    if (![429, 502, 503].includes(r.status)) return { status: r.status };
    const wait = Number(r.headers.get('retry-after') || 5) * 1000;
    await new Promise((res) => setTimeout(res, wait));
  }
  return { status: 'gave-up' };
}

function agentMessage(text) {
  return { role: 'ROLE_AGENT', messageId: uuid(), parts: [{ text }] };
}

async function waitForJob(jobId, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (jobResults.has(jobId)) return jobResults.get(jobId);
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

// ---------- task processing ----------
async function processTask(taskId) {
  const task = tasks.get(taskId);
  const secrets = taskSecrets.get(taskId);
  if (!task || task.status.state === 'TASK_STATE_CANCELED') return;

  const { text, data } = task._input;
  const issueKey = findIssueKey(data);
  const invocationType = data?.invocationType || 'CHAT';
  let resultText;

  // Comment mentions carry the comment body in the data part, so search text + data.
  const haystack = `${text || ''} ${JSON.stringify(task._input.allData || data || {})}`;
  if (/runner/i.test(haystack)) {
    const jobId = uuid();
    jobs.push({ jobId, taskId, scope: { request: text, issueKey }, createdAt: now() });
    const r = await waitForJob(jobId, 120_000);
    resultText = r
      ? `RegTrail runner result (${r.runnerName}, ${r.attestation}): ${r.summary}`
      : 'RegTrail: no runner picked up the job within 2 minutes. Is your laptop runner running?';
  } else {
    resultText = `RegTrail spike OK — received ${invocationType}${issueKey ? ` for ${issueKey}` : ''} at ${now()}.`;
  }

  task.status = { state: 'TASK_STATE_COMPLETED', message: agentMessage(resultText), timestamp: now() };
  task.artifacts = [{ artifactId: uuid(), name: 'result', parts: [{ text: resultText }] }];

  // Belt and braces for the spike: also write a Jira comment with the USER token, so we can see
  // the result even if the A2A final message shape needs adjusting.
  try {
    const c = await postJiraComment(secrets?.apiBaseUrl, secrets?.userToken, issueKey, resultText);
    console.log('comment:', c);
  } catch (e) { console.warn('comment failed', e.message); }

  try { await pushCallback(secrets, task); } catch (e) { console.warn('push failed', e.message); }
  taskSecrets.delete(taskId); // drop tokens once done
}

function publicTask(t) {
  const { _input, ...rest } = t;
  return rest;
}

// ---------- routes ----------
app.get('/healthz', (_req, res) => res.json({ ok: true, time: now(), appIdConfigured: Boolean(APP_ID) }));

// K8: A2A 1.0 JSON-RPC endpoint registered via rovo:agentConnector
app.post('/a2a/json-rpc', verifyFit, async (req, res) => {
  const { id, method, params } = req.body || {};
  capture(`a2a-${method || 'unknown'}`, req);

  if (method === 'SendMessage' || method === 'SendStreamingMessage') {
    const msg = params?.message || {};
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    const text = parts.map((p) => p.text).filter(Boolean).join('\n');
    const data = parts.find((p) => p.data)?.data || {};
    const allData = parts.filter((p) => p.data).map((p) => p.data);
    const task = {
      id: uuid(),
      contextId: msg.contextId || uuid(),
      status: { state: 'TASK_STATE_WORKING', message: agentMessage('RegTrail is working on it…'), timestamp: now() },
      _input: { text, data, allData },
    };
    tasks.set(task.id, task);
    taskSecrets.set(task.id, {
      userToken: req.headers['x-forge-oauth-user'],
      systemToken: req.headers['x-forge-oauth-system'],
      apiBaseUrl: apiBaseUrlFrom(req.fit),
      push: params?.configuration?.taskPushNotificationConfig,
    });
    res.json({ jsonrpc: '2.0', id, result: { task: publicTask(task) } });
    setImmediate(() => processTask(task.id).catch((e) => console.error('processTask', e)));
    return;
  }

  if (method === 'GetTask') {
    const t = tasks.get(params?.id);
    if (!t) return res.json({ jsonrpc: '2.0', id, error: { code: -32001, message: 'Task not found' } });
    return res.json({ jsonrpc: '2.0', id, result: GETTASK_WRAP ? { task: publicTask(t) } : publicTask(t) });
  }

  if (method === 'CancelTask') {
    const t = tasks.get(params?.id);
    if (!t) return res.json({ jsonrpc: '2.0', id, error: { code: -32001, message: 'Task not found' } });
    t.status = { state: 'TASK_STATE_CANCELED', timestamp: now() };
    taskSecrets.delete(t.id);
    return res.json({ jsonrpc: '2.0', id, result: publicTask(t) });
  }

  return res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
});

// Lifecycle: avi:forge:installed:app
app.post('/atlassian/installed', verifyFit, (req, res) => {
  capture('installed', req);
  const b = req.body || {};
  const cloudId = String(b?.context || '').split('/').pop();
  installations[b.id || uuid()] = { cloudId, context: b.context, installerAccountId: b.installerAccountId, environment: b.environment, at: now() };
  try { saveJson('installations.json', installations); } catch (e) { console.warn('save installations', e.message); }
  res.status(200).json({ ok: true });
});

// K10: invokeRemote from Forge functions (action / scheduled trigger).
// Accept several path shapes because the exact join of endpoint route + invokeRemote path is to be confirmed.
app.post(['/api/run', '/api/api/run', '/run', '/api/monitor', '/api/api/monitor', '/monitor'], verifyFit, async (req, res) => {
  capture(`invokeRemote${req.path.replace(/\//g, '-')}`, req);
  const runId = `R-${Math.floor(1000 + Math.random() * 9000)}`;
  const issueKey = req.body?.issueKey;
  let comment = { skipped: true };
  if (issueKey) {
    try {
      comment = await postJiraComment(apiBaseUrlFrom(req.fit), req.headers['x-forge-oauth-system'], issueKey,
        `RegTrail invokeRemote OK — run ${runId} queued for "${req.body?.text || 'test'}" at ${now()}.`);
    } catch (e) { comment = { error: e.message }; }
  }
  res.json({ ok: true, runId, receivedPath: req.path, comment, apiBaseUrlSeen: Boolean(apiBaseUrlFrom(req.fit)) });
});

// K11: outbound runner protocol (spike: shared key; full version uses per-runner registration keys + signatures)
function runnerAuth(req, res, next) {
  if (!RUNNER_KEY || req.headers['x-runner-key'] !== RUNNER_KEY) return res.status(401).json({ error: 'bad runner key' });
  next();
}

app.get('/runner/poll', runnerAuth, async (req, res) => {
  const end = Date.now() + 20_000; // long-poll up to 20 s
  while (Date.now() < end) {
    const job = jobs.shift();
    if (job) return res.json({ job });
    await new Promise((r) => setTimeout(r, 500));
  }
  res.status(204).end();
});

app.post('/runner/result', runnerAuth, (req, res) => {
  const { jobId, runnerName, attestation, summary } = req.body || {};
  if (!jobId) return res.status(400).json({ error: 'jobId required' });
  jobResults.set(jobId, { runnerName, attestation, summary, at: now() });
  res.json({ ok: true });
});

// Debug: download captured fixtures (protected). Remove or disable before submission.
app.get('/debug/fixtures', (req, res) => {
  if (!DEBUG_KEY || req.query.key !== DEBUG_KEY) return res.status(401).end();
  res.json(fs.readdirSync(FIX_DIR).sort());
});
app.get('/debug/fixtures/:name', (req, res) => {
  if (!DEBUG_KEY || req.query.key !== DEBUG_KEY) return res.status(401).end();
  const safe = path.basename(req.params.name);
  res.type('application/json').send(fs.readFileSync(path.join(FIX_DIR, safe), 'utf8'));
});

// Catch-all logger to discover unexpected paths during the spike.
app.all('*', (req, res) => {
  console.log('unmatched', req.method, req.path);
  capture('unmatched', req);
  res.status(404).json({ error: 'not found', path: req.path });
});

app.listen(PORT, () => console.log(`RegTrail spike gateway on :${PORT}`));
