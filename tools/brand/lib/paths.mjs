// Fixed locations used by the brand generator. Every path below is relative to the repository root.
import path from 'node:path';

export const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
export const packageDir = path.join(repoRoot, 'assets', 'brand', 'nevo-specflow-brand');
export const brandJsonPath = path.join(packageDir, 'brand.json');

/** Repository-relative POSIX path, as used in brand.json sources and generated files. */
export const repoPath = (absolute) => path.relative(repoRoot, absolute).split(path.sep).join('/');
export const fromRepo = (relative) => path.join(repoRoot, ...relative.split('/'));
export const fromPackage = (relative) => path.join(packageDir, ...relative.split('/'));

export const productSources = {
  mark: 'packages/specflow-ui/src/brand/nevo/NevoMark.tsx',
  logo: 'packages/specflow-ui/src/brand/nevo/NevoBrandLogo.tsx',
  palette: 'packages/specflow-ui/src/brand/nevo/palette.ts',
  colour: 'packages/nevo-ui/src/design-system/color.ts',
  themes: 'packages/nevo-ui/src/design-system/themes.ts',
  designSystemCss: 'packages/nevo-ui/src/design-system.css',
  interPackage: 'packages/nevo-ui/node_modules/@fontsource-variable/inter',
  readmeLogoLight: 'assets/brand/nevo-specflow-repository-light.svg',
  readmeLogoDark: 'assets/brand/nevo-specflow-repository-dark.svg',
  heroLight: 'assets/readme/specflow-hero.webp',
  heroDark: 'assets/readme/specflow-hero-dark.webp',
  /** The standard workflows the product ships (installed into a repository under .nevo/definitions/). */
  workflows: {
    specification: 'packages/specflow-engine/definitions/workflow/specification-standard.yaml',
    task: 'packages/specflow-engine/definitions/workflow/task-standard.yaml',
    taskUi: 'packages/specflow-engine/definitions/workflow/task-ui.yaml',
  },
};
