// fonts/: the Inter files the product ships (same package and subsets) and their OFL licence.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fromRepo, productSources } from '../lib/paths.mjs';

export function registerFonts(outputs, context) {
  const { family } = context.brand.typography;
  const packageDir = fromRepo(productSources.interPackage);
  outputs.own('fonts');
  for (const file of family.files) {
    const content = readFileSync(path.join(packageDir, 'files', file));
    outputs.addBinary(`fonts/${file}`, [content], () => content);
  }

  outputs.addText('fonts/OFL.txt', readFileSync(path.join(packageDir, 'LICENSE'), 'utf8'));
}
