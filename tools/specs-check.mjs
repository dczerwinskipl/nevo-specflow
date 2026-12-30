// Validates this repository's own `specs/active` and `specs/archive` with the Engine's parsers, the
// same check as `nevo-specflow specs validate .`. SpecFlow writes these folders, so Prettier does not
// check them (`.prettierignore`); a file the Engine cannot read fails `pnpm check:quality` here
// instead. A repository without Specifications passes. Needs the built Engine
// (`quality:build-prerequisites`).

import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, '..');
const { validateSpecificationFolders } = await import(
  pathToFileURL(join(root, 'packages', 'specflow-engine', 'dist', 'index.js')).href
);

const report = await validateSpecificationFolders(root);
for (const { severity, source, code, message } of report.problems) {
  console.log(`${severity}: ${source} [${code}] ${message}`);
}

if (report.hasErrors) {
  console.error('The Specifications of the repository have errors.');
  process.exit(1);
}

console.log(`OK — ${report.specifications} Specifications in ${join(root, 'specs')}`);
