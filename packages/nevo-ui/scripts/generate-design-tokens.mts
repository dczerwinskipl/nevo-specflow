import { writeFile } from 'node:fs/promises';

import { renderDesignTokensCss } from '../src/design-system/designTokens';

await writeFile(
  new URL('../src/design-system/tokens.generated.css', import.meta.url),
  renderDesignTokensCss(),
);
