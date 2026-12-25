#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const runner = fileURLToPath(new URL('../tests/run-all.mjs', import.meta.url));
const result = spawnSync(process.execPath, [runner, ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, ERESPIN_OFFLINE: '1', ERESPIN_LIVE_TEST: '0',
    ERESPIN_EDITOR_CHECK: '0', ERESPIN_REBIND_LIBRARY: '0', ERESPIN_IGNORE_DOTENV:'1',
    ERESPIN_PROVIDER:'replay', ERESPIN_API_KEY:'', ERESPIN_MODEL:'', LCEDA_CLI:'__no_eda_client_in_ci__' },
});
if (result.error) process.stderr.write(`${result.error.message}\n`);
process.exitCode = result.status ?? 1;
