'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const providerDirectory = path.join(projectRoot, 'provider');
const generalSuite = path.join(providerDirectory, 'provider.test.js');

if (!fs.existsSync(generalSuite)) {
  console.error('Missing provider/provider.test.js');
  process.exit(1);
}

const providerSpecificSuites = fs.readdirSync(providerDirectory)
  .filter(file => file.endsWith('.live.test.js'))
  .sort()
  .map(file => path.join('provider', file));

const suites = [
  path.join('provider', 'provider.test.js'),
  ...providerSpecificSuites,
];

console.log('Running the combined live integration suite for all providers:');
for (const suite of suites) console.log('  - ' + suite);

const result = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=1', ...suites],
  {
    cwd: projectRoot,
    env: { ...process.env, LIVE_PROVIDER_TESTS: 'true' },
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
