// Sanity checks for contracts/: JSON schemas compile, actions.json is well-formed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
for (const s of ['contracts/rulepack.schema.json', 'contracts/population.schema.json']) {
  ajv.compile(read(s));
  console.log('✓', s, 'compiles');
}
const actions = read('contracts/actions.json');
const keys = new Set();
for (const a of actions.actions) {
  if (keys.has(a.key)) throw new Error(`duplicate action ${a.key}`);
  keys.add(a.key);
  if (!a.gateway?.path?.startsWith('/api/')) throw new Error(`action ${a.key} must call /api/*`);
  for (const [name, i] of Object.entries(a.inputs)) {
    if (!['string', 'integer', 'number', 'boolean'].includes(i.type))
      throw new Error(`action ${a.key} input ${name} bad type`);
  }
}
console.log('✓ contracts/actions.json:', [...keys].join(', '));
