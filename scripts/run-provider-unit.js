'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const testDirectories = ['utils', 'provider'];
const testFiles = testDirectories.flatMap(directory => {
  const absoluteDirectory = path.join(projectRoot, directory);
  const suffix = directory === 'provider' ? '.unit.test.js' : '.test.js';

  return fs.readdirSync(absoluteDirectory)
    .filter(file => file.endsWith(suffix))
    .sort()
    .map(file => path.join(directory, file));
});

if (testFiles.length === 0) {
  console.error('No provider unit test files were found.');
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ['--test', '--test-reporter=spec', ...testFiles],
  {
    cwd: projectRoot,
    env: {
      ...process.env,
      LOG_ENABLED: 'false',
      LOG_LEVEL: 'silent',
    },
    stdio: 'inherit',
  }
);

if (result.error) {
  console.error('Unable to start provider unit tests:', result.error.message);
  process.exitCode = 1;
} else if (result.signal) {
  console.error('Provider unit tests terminated by signal:', result.signal);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
