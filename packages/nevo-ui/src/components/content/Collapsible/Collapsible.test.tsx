import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Collapsible } from './Collapsible';

describe('Collapsible', () => {
  it('renders an expanded React Aria disclosure contract', () => {
    const html = renderToStaticMarkup(
      <Collapsible isExpanded>
        <Collapsible.Trigger>Details</Collapsible.Trigger>
        <Collapsible.Content>Content</Collapsible.Content>
      </Collapsible>,
    );

    expect(html).toContain('data-expanded');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Content');
  });

  it('renders the collapsed state without product semantics', () => {
    const html = renderToStaticMarkup(
      <Collapsible isExpanded={false}>
        <Collapsible.Trigger>Details</Collapsible.Trigger>
        <Collapsible.Content>Content</Collapsible.Content>
      </Collapsible>,
    );

    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-expanded=""');
  });

  it('scopes chevron rotation to each trigger aria-expanded state when nested (#403)', () => {
    const html = renderToStaticMarkup(
      <Collapsible isExpanded>
        <Collapsible.Trigger>Outer</Collapsible.Trigger>
        <Collapsible.Content>
          <Collapsible isExpanded={false}>
            <Collapsible.Trigger>Inner</Collapsible.Trigger>
            <Collapsible.Content>Inner body</Collapsible.Content>
          </Collapsible>
        </Collapsible.Content>
      </Collapsible>,
    );

    expect(html).toContain('group/collapsible-trigger');
    expect(html).toContain('group-aria-expanded/collapsible-trigger:rotate-90');
    expect(html).not.toContain('group-data-[expanded]/collapsible:rotate-90');
  });
});
