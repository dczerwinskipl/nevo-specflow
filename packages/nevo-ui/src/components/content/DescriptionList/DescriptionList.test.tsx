import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DescriptionList } from './DescriptionList';

const list = (layout?: 'aligned' | 'inline' | 'stacked') =>
  renderToStaticMarkup(
    <DescriptionList layout={layout} aria-label="Facts">
      <DescriptionList.Item>
        <DescriptionList.Term>Base</DescriptionList.Term>
        <DescriptionList.Detail note="Quiet caveat">main</DescriptionList.Detail>
      </DescriptionList.Item>
      <DescriptionList.Item>
        <DescriptionList.Term>Folder</DescriptionList.Term>
        <DescriptionList.Detail emphasis="secondary">C:/work</DescriptionList.Detail>
      </DescriptionList.Item>
    </DescriptionList>,
  );

describe('DescriptionList', () => {
  it('renders a real description list with terms and details', () => {
    const markup = list();
    expect(markup.startsWith('<dl')).toBe(true);
    expect(markup.match(/<dt/g)).toHaveLength(2);
    expect(markup.match(/<dd/g)).toHaveLength(2);
    expect(markup).toContain('aria-label="Facts"');
  });

  it('aligns terms in one column by default and lets items disappear into the grid', () => {
    const markup = list();
    expect(markup).toContain('grid-cols-[minmax(0,max-content)_minmax(0,1fr)]');
    expect(markup).toContain('class="contents"');
  });

  it('keeps each pair on a wrapping line in the inline layout', () => {
    const markup = list('inline');
    expect(markup).toContain('flex min-w-0 flex-wrap');
    expect(markup).not.toContain('grid-cols-[');
  });

  it('puts each value under its term in the stacked layout', () => {
    const markup = list('stacked');
    expect(markup).toMatch(/<dl class="[^"]*\bgrid gap-x-6 gap-y-2"/u);
    expect(markup).not.toContain('grid-cols-[');
    expect(markup).not.toContain('class="contents"');
    expect(markup).not.toContain('max-w-48');
  });

  it('puts the note under the value and uses the emphasis text role', () => {
    const markup = list();
    expect(markup).toContain('Quiet caveat');
    expect(markup).toContain('text-content-primary');
    expect(markup).toContain('text-content-secondary');
  });

  it('wraps the value in a block, so block content such as paragraphs stays valid HTML', () => {
    const markup = renderToStaticMarkup(
      <DescriptionList>
        <DescriptionList.Item>
          <DescriptionList.Term>Reason</DescriptionList.Term>
          <DescriptionList.Detail note="caveat">
            <p>First paragraph.</p>
            <p>Second paragraph.</p>
          </DescriptionList.Detail>
        </DescriptionList.Item>
      </DescriptionList>,
    );
    expect(markup).not.toMatch(/<span[^>]*>(?:(?!<\/span>).)*<p>/su);
    expect(markup).toMatch(/<dd[^>]*><div[^>]*><p>First paragraph\.<\/p>/u);
  });
});
