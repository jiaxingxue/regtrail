// Validates app/manifest.yml against the official @forge/manifest JSON schema (forge lint needs a login).
// Also enforces RegTrail invariants: app.id, remote key/baseUrl, scopes decided in Wave 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import YAML from 'yaml';
import Ajv from 'ajv';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = YAML.parse(fs.readFileSync(path.join(root, 'app/manifest.yml'), 'utf8'));
let errors = 0;
const fail = (m) => {
  console.error('✗', m);
  errors++;
};

const APP_ID = 'ari:cloud:ecosystem::app/574479d2-293a-4abd-9cfd-382118888bec';
if (manifest.app?.id !== APP_ID) fail(`app.id must be ${APP_ID}`);
const remote = (manifest.remotes || []).find((r) => r.key === 'gateway');
if (remote?.baseUrl !== 'https://regtrail-gw-chris.fly.dev')
  fail('remote "gateway" baseUrl must be https://regtrail-gw-chris.fly.dev');
const expectedScopes = [
  'read:app-system-token',
  'read:app-user-token',
  'read:jira-user',
  'read:jira-work',
  'read:page:confluence',
  'read:space:confluence',
  'search:confluence',
  'storage:app',
  'write:jira-work',
  'write:page:confluence',
];
const scopes = [...(manifest.permissions?.scopes || [])].sort();
if (JSON.stringify(scopes) !== JSON.stringify(expectedScopes))
  fail(`scopes changed (${scopes.join(', ')}); scope changes need Chris's approval (docs/build-log/NEEDS-CHRIS.md)`);
const agentName = manifest.modules?.['rovo:agentConnector']?.[0]?.name;
if (agentName !== 'RegTrail Test Runner') fail('agentConnector name must stay "RegTrail Test Runner"');

// Resources and skill dirs exist.
for (const r of manifest.resources || [])
  if (!fs.existsSync(path.join(root, 'app', r.path))) fail(`resource ${r.key} path missing: ${r.path}`);
for (const s of manifest.modules?.['rovo:skill'] || [])
  if (!fs.existsSync(path.join(root, 'app', s.source.dir, 'SKILL.md'))) fail(`skill ${s.key} missing SKILL.md`);
const skillKeys = new Set((manifest.modules?.['rovo:skill'] || []).map((s) => s.key));
for (const a of manifest.modules?.['rovo:agent'] || [])
  for (const k of a.skills || []) if (!skillKeys.has(k)) fail(`agent ${a.key} lists unknown skill ${k}`);
// Every action is listed in contracts/actions.json.
const contract = JSON.parse(fs.readFileSync(path.join(root, 'contracts/actions.json'), 'utf8'));
const contractKeys = contract.actions.map((a) => a.key).sort();
const actionKeys = (manifest.modules?.action || []).map((a) => a.key).sort();
if (JSON.stringify(contractKeys) !== JSON.stringify(actionKeys))
  fail(`actions differ from contracts/actions.json: ${actionKeys} vs ${contractKeys}`);

// Official schema.
let schemaPath;
try {
  schemaPath = require.resolve('@forge/manifest/out/schema/manifest-schema.json', { paths: [root] });
} catch {
  console.warn('! @forge/manifest not installed; skipping JSON-schema validation');
}
if (schemaPath) {
  const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
  const validate = ajv.compile(JSON.parse(fs.readFileSync(schemaPath, 'utf8')));
  // The published @forge/manifest schema lags Forge CLI 16.1 for rovo:agentConnector (productContexts,
  // agent2Agent.version, jsonRpcTransport.pushNotifications). Those fields were deployed successfully in
  // spike K8 (docs/spikes.md), so errors under that module are ignored. It also lacks the top-level `app.rovo`
  // block (tag, description, keywords) that rovo:skill requires; Chris's `forge lint` (CLI 16.1) passes with it
  // (Dec 15, b574679), so that one additional property is allowed.
  const KNOWN_LAG = /^\/modules\/rovo:agentConnector\//;
  const isAppRovo = (e) => e.instancePath === '/app' && e.params?.additionalProperty === 'rovo';
  // rovo:agent `skills` (rovo:skill Preview) is newer than the npm schema too; forge lint is the real check.
  const isAgentSkills = (e) =>
    /^\/modules\/rovo:agent\/\d+$/.test(e.instancePath) && e.params?.additionalProperty === 'skills';
  if (!validate(manifest)) {
    const real = validate.errors.filter(
      (e) => !KNOWN_LAG.test(e.instancePath + '/') && !isAppRovo(e) && !isAgentSkills(e),
    );
    for (const e of real.filter((e) => e.keyword !== 'oneOf' && e.keyword !== 'if').slice(0, 30))
      fail(`schema ${e.instancePath} ${e.message} ${JSON.stringify(e.params)}`);
  }
}
if (errors) process.exit(1);
console.log('✓ app/manifest.yml OK');
