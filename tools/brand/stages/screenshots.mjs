// screenshots/: real product screens captured by tools/brand/capture-screenshots.mjs, not by the
// build. The build only verifies them, without a browser: every screenshot brand.json lists exists,
// its SHA-256 matches screenshots/provenance.json, and the folder holds nothing else. So an edited,
// missing or unlisted screenshot fails both `pnpm brand:build` and `pnpm brand:check`.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fromPackage } from '../lib/paths.mjs';

export function readProvenance(brand) {
  const { screenshots } = brand.designReferences;
  const file = fromPackage(screenshots.provenance);
  if (!existsSync(file)) {
    throw new Error(
      `brand: ${screenshots.provenance} is missing; run tools/brand/capture-screenshots.mjs`,
    );
  }

  return JSON.parse(readFileSync(file, 'utf8'));
}

export function verifyScreenshots(brand) {
  const { screenshots } = brand.designReferences;
  const provenance = readProvenance(brand);
  const problems = [];
  const listed = new Set(screenshots.items.map((item) => item.file));
  for (const item of screenshots.items) {
    const file = fromPackage(`${screenshots.dir}/${item.file}`);
    const recorded = provenance.files?.[item.file];
    if (!existsSync(file)) {
      problems.push(`${screenshots.dir}/${item.file} is missing`);
    } else if (!recorded) {
      problems.push(`${item.file} has no entry in ${screenshots.provenance}`);
    } else if (createHash('sha256').update(readFileSync(file)).digest('hex') !== recorded.sha256) {
      problems.push(`${item.file} differs from its recorded capture (edited or replaced by hand)`);
    } else if (recorded.route !== item.route || recorded.theme !== item.theme) {
      problems.push(`${item.file} was captured from another route or theme than brand.json lists`);
    }
  }

  const provenanceName = screenshots.provenance.split('/').pop();
  for (const name of readdirSync(fromPackage(screenshots.dir))) {
    if (name !== provenanceName && !listed.has(name)) {
      problems.push(`${screenshots.dir}/${name} is not listed in brand.json`);
    }
  }

  if (problems.length) {
    throw new Error(
      `brand: screenshots do not verify (capture them again with tools/brand/capture-screenshots.mjs):\n  - ${problems.join('\n  - ')}`,
    );
  }

  return provenance;
}

/** Verifies the screenshots; they are package assets, so nothing is rendered or written here. */
export function registerScreenshots(outputs, context) {
  context.screenshots = verifyScreenshots(context.brand);
}
