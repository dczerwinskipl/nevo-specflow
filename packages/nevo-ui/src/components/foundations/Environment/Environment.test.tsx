import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { workspaceSurfaceClassName } from '../../../design-system/environmentRecipes';
import { AppBackground, WorkspaceSurface } from './Environment';

describe('environment foundations', () => {
  it('scopes only the brand at the reusable root and leaves the ambient to the appearance', () => {
    const html = renderToStaticMarkup(<AppBackground brandPrimary="#7c3aed" />);

    expect(html).toContain('data-nevo-brand=""');
    expect(html).toContain(
      'style="--color-brand-primary:#7c3aed;--color-action-primary:#7c3aed;--color-action-primary-hover:#6831c7;--brand-focus-ring-white-dark:34%;--brand-link-dark:#ccb2f8;--brand-link-hover-dark:#decefb;--brand-focus-ring-white-light:0%;--brand-link-light:#7135d8;--brand-link-hover-light:#5c2baf"',
    );
    expect(html).not.toContain('--background-image');
  });

  it('uses the shared workspace material and keeps blur optional', () => {
    const runtime = renderToStaticMarkup(<WorkspaceSurface />);
    const capture = renderToStaticMarkup(<WorkspaceSurface blur={false} />);

    expect(runtime).toContain(workspaceSurfaceClassName);
    expect(runtime).toContain('workspace-surface-material');
    expect(runtime).not.toContain('bg-app-base');
    expect(runtime).toContain('backdrop-blur-sm');
    expect(capture).toContain(workspaceSurfaceClassName);
    expect(capture).not.toContain('backdrop-blur-sm');
  });

  it('retains the semantic host and content when a descendant owns the material', () => {
    const html = renderToStaticMarkup(
      <WorkspaceSurface as="main" material={false} className="h-full">
        Draft content
      </WorkspaceSurface>,
    );
    expect(html).toContain('<main');
    expect(html).toContain('Draft content');
    expect(html).not.toContain('workspace-surface-material');
    expect(html).not.toContain('backdrop-blur-sm');
    expect(html).toContain('h-full');
  });

  it('keeps Storybook previews wired to the production foundations', async () => {
    const [appStory, workspaceStory] = await Promise.all([
      readFile('src/components/foundations/Environment/AppBackground.stories.tsx', 'utf8'),
      readFile('src/components/foundations/Environment/Workspace.stories.tsx', 'utf8'),
    ]);

    expect(appStory).toContain("from './Environment'");
    expect(workspaceStory).toContain("from './Environment'");
    expect(workspaceStory).toContain('<WorkspaceSurface');
  });
});
