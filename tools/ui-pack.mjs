// Packs @nevo/ui and @nevo/http-client as tarballs an application outside this repository installs
// with a `file:` dependency: `pnpm ui:pack [--to <directory>]`.
//
// The version ends with a hash of the packed content. Package managers keep the installed package
// when a tarball changes under the same version, so every different build needs its own version.
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, '.artifacts', 'ui');
const toIndex = process.argv.indexOf('--to');
const target = toIndex === -1 ? undefined : process.argv[toIndex + 1];

if (toIndex !== -1 && !target) {
  throw new Error('--to needs a directory.');
}

// pnpm is a .cmd shim on Windows, which needs a shell. The arguments are constants; paths are only
// ever passed as `cwd`.
const pnpm = (command, cwd = root) =>
  execSync(`pnpm ${command}`, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

/** Copies a built workspace package without what only this repository uses. */
function stagePackage(directory, stage) {
  const source = path.join(root, 'packages', directory);
  mkdirSync(stage, { recursive: true });
  cpSync(path.join(source, 'dist'), path.join(stage, 'dist'), { recursive: true });
  cpSync(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE'));

  const manifest = readJson(path.join(source, 'package.json'));
  delete manifest.private;
  delete manifest.scripts;
  delete manifest.devDependencies;

  // Internal packages exist in no registry, so they travel inside the tarball.
  const internal = Object.entries(manifest.dependencies ?? {})
    .filter(([, range]) => range.startsWith('workspace:'))
    .map(([name]) => name);
  for (const name of internal) {
    manifest.dependencies[name] = readJson(
      path.join(root, 'packages', name.replace('@nevo/', ''), 'package.json'),
    ).version;
  }

  return { manifest, internal };
}

function contentHash(directory) {
  const hash = createHash('sha256');
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => [path.relative(directory, file).replaceAll('\\', '/'), file])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [name, file] of files) {
    hash.update(`${name}\0`).update(readFileSync(file)).update('\0');
  }

  return hash.digest('hex').slice(0, 10);
}

function pack(directory) {
  const stage = path.join(output, 'stage', directory);
  const { manifest, internal } = stagePackage(directory, stage);
  for (const name of internal) {
    const nested = path.join(stage, 'node_modules', name);
    const bundled = stagePackage(name.replace('@nevo/', ''), nested);
    writeJson(path.join(nested, 'package.json'), bundled.manifest);
  }

  if (internal.length > 0) {
    manifest.bundledDependencies = internal;
  }

  writeJson(path.join(stage, 'package.json'), manifest);
  const commit = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  manifest.version = `${manifest.version}-g${commit}.h${contentHash(stage)}`;
  writeJson(path.join(stage, 'package.json'), manifest);

  // The isolated linker of this workspace refuses bundled dependencies.
  pnpm('--config.node-linker=hoisted pack --pack-destination ../../packed', stage);

  return `${manifest.name.replace('@', '').replace('/', '-')}-${manifest.version}.tgz`;
}

rmSync(output, { recursive: true, force: true });
mkdirSync(path.join(output, 'packed'), { recursive: true });
pnpm('exec turbo run build --filter=@nevo/ui --filter=@nevo/http-client --output-logs=errors-only');

for (const file of ['nevo-ui', 'http-client'].map(pack)) {
  if (target) {
    mkdirSync(path.resolve(target), { recursive: true });
    cpSync(path.join(output, 'packed', file), path.join(path.resolve(target), file));
  }

  console.log(path.join(target ? path.resolve(target) : path.join(output, 'packed'), file));
}
