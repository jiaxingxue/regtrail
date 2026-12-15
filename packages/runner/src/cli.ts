#!/usr/bin/env node
// regtrail-runner CLI: `register` and `start`. See packages/runner/README.md.
import { runCli } from './cli-main.js';

const controller = new AbortController();
let interrupts = 0;
const onSignal = () => {
  interrupts++;
  if (interrupts > 1) process.exit(130);
  console.error('Stopping runner (press Ctrl-C again to force)...');
  controller.abort();
};
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

const code = await runCli(process.argv.slice(2), {
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  signal: controller.signal,
});
process.exit(code);
