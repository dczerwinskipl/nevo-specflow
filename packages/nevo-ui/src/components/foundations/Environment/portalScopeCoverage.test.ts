import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const adapters = [
  'components/overlays/Menu/Menu.tsx',
  'components/overlays/Menu/ContextMenu.tsx',
  'components/overlays/Popover/Popover.tsx',
  'components/overlays/Tooltip/Tooltip.tsx',
  'components/overlays/Dialog/Dialog.tsx',
  'components/overlays/AlertDialog/AlertDialog.tsx',
  'components/overlays/Drawer/Drawer.tsx',
  'components/forms/Select/Select.tsx',
  'components/forms/Combobox/Combobox.tsx',
  'components/forms/DateTime/shared/AdaptivePickerSurface.tsx',
  'components/forms/DateTime/shared/PickerPopover.tsx',
  // Radix Toast creates its portal internally, so a syntax-only Portal search cannot find it.
  'components/feedback/Toast/Toast.tsx',
] as const;

/** App floating regions use an explicit AppFloatingOutlet within their own application environment. */
const outletOwnedPortals = ['app/floating/AppFloating.tsx'];

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(path);
      }

      return entry.name.endsWith('.tsx') && !/\.(?:stories|test|stories-support)\./.test(entry.name)
        ? [path]
        : [];
    }),
  );

  return paths.flat();
}

describe('portal environment adapter coverage', () => {
  it('keeps every explicit portal adapter in the environment contract', async () => {
    const files = await sourceFiles('src');
    const found: string[] = [];
    for (const file of files) {
      const source = await readFile(file, 'utf8');
      if (
        /<[\w]+\.Portal\b|\bcreatePortal\s*\(|(?:Popover|ModalOverlay)\s+as\s+Aria|from 'react-aria-components'/.test(
          source,
        )
      ) {
        // A React Aria import alone is not a portal: identify the actual overlay elements.
        if (
          /<[\w]+\.Portal\b|\bcreatePortal\s*\(|<(?:AriaPopover|Popover|ModalOverlay)\b/.test(
            source,
          )
        ) {
          found.push(relative('src', file).replaceAll('\\', '/'));
        }
      }
    }

    expect(found.filter((file) => !outletOwnedPortals.includes(file)).sort()).toEqual(
      adapters.filter((file) => !file.endsWith('/Toast.tsx')).sort(),
    );
  });

  it.each(adapters)('%s opts into source scope propagation', async (file) => {
    const source = await readFile(join('src', file), 'utf8');
    expect(source).toContain('usePortalScope');
    expect(source).toContain('scope.source');
    expect(source).toContain('scope.attributes');
    expect(source).toContain('scope.style');
  });
});
