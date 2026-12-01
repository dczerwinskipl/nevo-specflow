import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CrmExample, crmEnvironmentPrimary, crmIdentity } from './CrmExample';

describe('CrmExample', () => {
  it('composes the customer table and responsive workspace without bespoke controls', () => {
    const html = renderToStaticMarkup(<CrmExample width={1280} />);

    expect(html).toContain('Northstar Labs');
    expect(html).toContain('Search customers');
    expect(html).toContain('New customer');
    expect(html).toContain('lucide-users');
    expect(html).toContain('w-content-xwide');
  });

  it('scopes its brand on the shell and keeps its own darker action colour', () => {
    const html = renderToStaticMarkup(<CrmExample width={1280} />);

    expect(html).toContain('data-nevo-brand=""');
    expect(html).toContain(`--color-brand-primary:${crmEnvironmentPrimary}`);
    // The example's inline override replaces the derived action fill on the same element.
    expect(html).toContain(
      `--color-action-primary:color-mix(in oklab, ${crmIdentity.coreColor}, black 24%)`,
    );
    // Ambient light belongs to the theme's appearance, not to the brand.
    expect(html).not.toContain('--background-image');
  });

  it('derives the environment seed from the example identity', () => {
    expect(crmEnvironmentPrimary).toBe(crmIdentity.coreColor);
  });
});
