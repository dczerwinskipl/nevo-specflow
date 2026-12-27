import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Package test suites that CI splits into parts (`package-test` matrix in ci.yml). Each part runs
 * `vitest run --shard=<part>/<parts>`: Vitest assigns every test file to exactly one part.
 *
 * `--audit` lists the test files of the whole suite and of every part and fails unless the parts
 * partition the suite exactly, so a new test file can never fall outside the CI run.
 *
 * Usage: node tools/ci-package-shards.mjs --audit
 */
export const packageShards = {
  // 11-20 minutes in one job against a 20-minute limit; two parts measured about 1890 s / 1290 s
  // of file time on a slow runner (run 52039753983). Pull requests run a few unit test files in
  // one job (ci.yml).
  '@nevo/specflow-engine': { directory: 'packages/specflow-engine', parts: 2 },
  // 14-19 minutes in one job against a 20-minute limit; two parts measured about 1190 s / 1110 s
  // of file time (run 48158892442).
  '@nevo/specflow-runtime': { directory: 'packages/specflow-runtime', parts: 2 },
  // 13-19 minutes in one job; three parts measured about 340 s / 220 s / 350 s of file time on a
  // slow runner (run 51791838807). Pull requests run fewer (tools/ci-storybook-scope.mjs).
  'nevo-repo-storybook': { directory: 'tools/storybook', parts: 3 },
};

/** The `--shard` values of a suite in `parts` jobs, or `['']` for a suite in one job. */
export function shardValues(parts) {
  return parts === 1 ? [''] : Array.from({ length: parts }, (_, index) => `${index + 1}/${parts}`);
}

/** The `--shard` values of a whole package. */
export function shardsOf(packageName) {
  return shardValues(packageShards[packageName]?.parts ?? 1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function listFiles(directory, shard) {
  const packageRoot = join(root, directory);
  const run = spawnSync(
    process.execPath,
    [
      join(packageRoot, 'node_modules', 'vitest', 'vitest.mjs'),
      'list',
      '--filesOnly',
      '--json',
      ...(shard ? [`--shard=${shard}`] : []),
    ],
    { cwd: packageRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  if (run.status !== 0) {
    throw new Error(`vitest list ${shard || '(all)'} failed in ${directory}:\n${run.stderr}`);
  }

  // Outside CI Storybook can print a notice after the list (it created its project record).
  const list = run.stdout.slice(0, run.stdout.lastIndexOf(']') + 1);

  return JSON.parse(list).map((entry) => entry.file);
}

function audit() {
  const problems = [];
  for (const [packageName, { directory }] of Object.entries(packageShards)) {
    const all = listFiles(directory, '');
    const seen = new Map();
    for (const shard of shardsOf(packageName)) {
      const files = listFiles(directory, shard);
      if (files.length === 0) {
        problems.push(`${packageName} ${shard}: empty part`);
      }

      for (const file of files) {
        seen.set(file, (seen.get(file) ?? 0) + 1);
      }

      console.log(`${packageName} ${shard}: ${files.length} files`);
    }

    for (const file of all) {
      const count = seen.get(file) ?? 0;
      if (count !== 1) {
        problems.push(`${packageName} ${file}: in ${count} parts (expected 1)`);
      }
    }

    for (const file of seen.keys()) {
      if (!all.includes(file)) {
        problems.push(`${packageName} ${file}: in a part but not in the suite`);
      }
    }

    console.log(`${packageName}: ${all.length} files in ${shardsOf(packageName).length} parts`);
  }

  if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exit(1);
  }

  console.log('package shard audit ok');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--audit')) {
    throw new Error('Usage: node tools/ci-package-shards.mjs --audit');
  }

  audit();
}
