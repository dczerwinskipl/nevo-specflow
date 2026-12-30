// Collects generated outputs. Text outputs are compared byte for byte in --check mode. Binary
// outputs (PNG, PDF, fonts) register the exact document they are rendered from; its hash, with the
// renderer code, goes into build-manifest.json, a text output. So --check fails when a binary's
// inputs changed and the binary was not rebuilt, and a build re-renders only binaries whose input
// hash changed. Every output directory the generator owns is also checked for stale files.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fromPackage, packageDir } from './paths.mjs';

export const GENERATED_HEADER = 'Generated from brand.json by tools/brand/build.mjs — do not edit';
export const MANIFEST = 'build-manifest.json';

// Hashes must match on every platform: text is hashed with LF line endings whatever the checkout.
const lf = (value) => value.replaceAll('\r\n', '\n');
const rendererCode = lf(readFileSync(new URL('./render.mjs', import.meta.url), 'utf8'));

export function createOutputs() {
  const text = new Map();
  const binary = new Map();
  const ownedDirs = new Set();

  return {
    text,
    binary,
    ownedDirs,
    /** Declares a directory whose whole content is generated (stale files are reported). */
    own(dir) {
      ownedDirs.add(dir);
    },
    addText(relative, content) {
      text.set(relative, content.endsWith('\n') ? content : `${content}\n`);
    },
    /**
     * A binary output. `inputs` must hold everything the bytes depend on (the rendered document
     * with its inlined fonts and images, sizes and scales); `produce` renders it.
     */
    addBinary(relative, inputs, produce) {
      const hash = createHash('sha256').update(rendererCode);
      for (const input of inputs) {
        hash.update(typeof input === 'string' ? lf(input) : Buffer.from(input));
        hash.update('\0');
      }

      binary.set(relative, { hash: hash.digest('hex'), produce });
    },
    /** Adds build-manifest.json; call after every stage has registered its outputs. */
    addManifest() {
      const entries = [...binary].sort(([a], [b]) => a.localeCompare(b));
      this.addText(
        MANIFEST,
        JSON.stringify(
          {
            $comment: `${GENERATED_HEADER}. Input hash of every binary output.`,
            binaries: Object.fromEntries(
              entries.map(([relative, entry]) => [relative, entry.hash]),
            ),
          },
          null,
          2,
        ),
      );
    },
  };
}

function listFiles(dir) {
  const absolute = fromPackage(dir);
  if (!existsSync(absolute)) {
    return [];
  }

  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(packageDir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'),
    );
}

export function staleFiles(outputs) {
  const expected = new Set([...outputs.text.keys(), ...outputs.binary.keys()]);

  return [...outputs.ownedDirs].flatMap((dir) =>
    listFiles(dir).filter((file) => !expected.has(file)),
  );
}

export function checkOutputs(outputs) {
  const problems = [];
  for (const [relative, content] of outputs.text) {
    const absolute = fromPackage(relative);
    if (!existsSync(absolute)) {
      problems.push(`missing: ${relative}`);
    } else if (readFileSync(absolute, 'utf8') !== content) {
      problems.push(
        relative === MANIFEST
          ? `out of date: ${MANIFEST} (binary inputs changed; PNG/PDF outputs were not rebuilt)`
          : `out of date: ${relative}`,
      );
    }
  }

  for (const relative of outputs.binary.keys()) {
    if (!existsSync(fromPackage(relative))) {
      problems.push(`missing: ${relative}`);
    }
  }

  for (const relative of staleFiles(outputs)) {
    problems.push(`stale (no longer generated): ${relative}`);
  }

  return problems;
}

function readManifest() {
  try {
    return JSON.parse(readFileSync(fromPackage(MANIFEST), 'utf8')).binaries ?? {};
  } catch {
    return {};
  }
}

/** Writes every output; binaries whose input hash matches the committed manifest are kept. */
export async function writeOutputs(outputs, context) {
  const previous = readManifest();
  for (const relative of staleFiles(outputs)) {
    rmSync(fromPackage(relative));
  }

  const write = (relative, content) => {
    const absolute = fromPackage(relative);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  };

  for (const [relative, content] of outputs.text) {
    if (relative !== MANIFEST) {
      write(relative, content);
    }
  }

  let rendered = 0;
  for (const [relative, { hash, produce }] of outputs.binary) {
    if (previous[relative] === hash && existsSync(fromPackage(relative))) {
      continue;
    }

    write(relative, await produce(context));
    rendered += 1;
  }

  // The manifest goes last, so an interrupted build never records hashes it did not render.
  if (outputs.text.has(MANIFEST)) {
    write(MANIFEST, outputs.text.get(MANIFEST));
  }

  return { rendered };
}
