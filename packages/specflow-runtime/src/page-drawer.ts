import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runPageDrawer } from './features/page-pictures/drawer/program';

// Import-safe package entry: build surface validation imports every export. Installed pnpm paths may
// lead through a link, so the physical files are compared.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await runPageDrawer();
}

export {};
