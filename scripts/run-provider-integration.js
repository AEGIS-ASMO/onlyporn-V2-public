'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const suite = path.join(projectRoot, 'provider', 'provider.test.js');

if (!fs.existsSync(suite)) {
  console.error('Missing combined provider integration suite: provider/provider.test.js');
  process.exit(1);
}

console.log('Running serial live integration checks for all registered providers.');

const result = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=1', '--test-reporter=spec', suite],
  {
    cwd: projectRoot,
    env: {
      ...process.env,
      LIVE_PROVIDER_TESTS: 'true',
      LOG_ENABLED: 'false',
      LOG_LEVEL: 'silent',
    },
    stdio: 'inherit',
  }
);

if (result.error) {
  console.error('Unable to start provider integration tests:', result.error.message);
  process.exitCode = 1;
} else if (result.signal) {
  console.error('Provider integration tests terminated by signal:', result.signal);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
