// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FloatingWindow, FloatingWindowHost } from './FloatingWindows';

afterEach(cleanup);

describe('FloatingWindow border', () => {
  it('keeps the notification accent as the only border colour, also over the material', async () => {
    const { container } = render(
      <FloatingWindowHost>
        <FloatingWindow id="plain" title="Plain">
          Plain
        </FloatingWindow>
        <FloatingWindow id="notified" notification title="Notified">
          Notified
        </FloatingWindow>
      </FloatingWindowHost>,
    );
    const plain = container.querySelector('#plain')!.className;
    const notified = container.querySelector('#notified')!.className;

    expect(plain).toContain('border-border-default');
    expect(notified).toContain('border-action-primary/60');
    expect(notified).not.toContain('border-border-default');
    // The material recipes never set a border colour, so the host's semantic border stays.
    expect(await readFile('src/design-system/materials.css', 'utf8')).not.toMatch(/border-color/);
  });
});
