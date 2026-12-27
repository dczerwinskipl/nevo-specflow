import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InlineNote } from './InlineNote';

describe('InlineNote', () => {
  it('is a paragraph with a decorative icon and the text', () => {
    const markup = renderToStaticMarkup(
      <InlineNote>Other specifications use this folder.</InlineNote>,
    );
    expect(markup.startsWith('<p')).toBe(true);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('Other specifications use this folder.');
    expect(markup).not.toContain('role=');
  });

  it('colours the attention icon with the status token and keeps info muted', () => {
    expect(renderToStaticMarkup(<InlineNote tone="attention">Careful</InlineNote>)).toContain(
      'text-status-attention',
    );
    expect(renderToStaticMarkup(<InlineNote>Fine</InlineNote>)).toContain('text-content-muted');
  });

  it('marks a danger note with the danger status colour', () => {
    expect(renderToStaticMarkup(<InlineNote tone="danger">Missing</InlineNote>)).toContain(
      'text-status-danger',
    );
  });

  it('marks a finished state with the success glyph and colour', () => {
    const markup = renderToStaticMarkup(<InlineNote tone="success">Ready</InlineNote>);
    expect(markup).toContain('text-status-success');
    expect(markup.startsWith('<p')).toBe(true);
  });

  it('shows a title, its explanation, actions and details on one text edge, outside a paragraph', () => {
    const markup = renderToStaticMarkup(
      <InlineNote
        role="alert"
        tone="attention"
        title="Not started"
        actions={<button type="button">Open</button>}
        details={<pre>fatal</pre>}
      >
        An agent works here.
      </InlineNote>,
    );
    expect(markup).toMatch(/^<div class="[^"]*items-start gap-2[^"]*" role="alert"/u);
    expect(markup).not.toMatch(/<p[ >]/u);
    expect(markup).not.toContain('title="');
    const order = ['Not started', 'An agent works here.', 'Open', 'fatal'].map((text) =>
      markup.indexOf(text),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The icon follows the title's line, the taller of the two.
    expect(markup).toContain('flex h-[1lh] shrink-0 items-center text-label-md');
  });

  it('puts an action at the end of the title and its text, before the details', () => {
    const markup = renderToStaticMarkup(
      <InlineNote title="Merge conflict" end={<button type="button">Show</button>} details="a.ts">
        Update the branch.
      </InlineNote>,
    );
    const order = ['Merge conflict', 'Update the branch.', 'Show', 'a.ts'].map((text) =>
      markup.indexOf(text),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(markup).toContain('flex-wrap items-center justify-between');
  });

  it('stays a paragraph when the optional parts are absent or false', () => {
    const markup = renderToStaticMarkup(
      <InlineNote title={undefined} actions={false} details={null}>
        Plain
      </InlineNote>,
    );
    expect(markup.startsWith('<p')).toBe(true);
  });

  it('announces the title and its text, never the actions or what the details open', () => {
    const markup = renderToStaticMarkup(
      <InlineNote announce="status" title="Merge conflict" actions="act" end="end" details="a.ts">
        Update the branch.
      </InlineNote>,
    );
    expect(markup.match(/role="status"/gu)).toHaveLength(1);
    const region = /role="status">(.*?<\/div>.*?<\/div>)<\/div>/u.exec(markup)![1]!;
    expect([...region.matchAll(/>([^<]+)</gu)].map(([, text]) => text)).toEqual([
      'Merge conflict',
      'Update the branch.',
    ]);
    expect(
      renderToStaticMarkup(
        <InlineNote announce="alert" details="fatal">
          Cannot reach origin.
        </InlineNote>,
      ),
    ).toMatch(/<span [^>]*role="alert">Cannot reach origin\.<\/span>/u);
    expect(renderToStaticMarkup(<InlineNote announce="status">Plain</InlineNote>)).toMatch(
      /^<p [^>]*role="status"/u,
    );
  });

  it('shows an element as its icon, such as a spinner', () => {
    expect(
      renderToStaticMarkup(
        <InlineNote title="Checking…" icon={<i data-spinner="" />}>
          Wait
        </InlineNote>,
      ),
    ).toContain('data-spinner');
  });

  it('can drop the icon and merges the consumer class', () => {
    const markup = renderToStaticMarkup(
      <InlineNote icon={null} className="col-start-2">
        Plain
      </InlineNote>,
    );
    expect(markup).not.toContain('<svg');
    expect(markup).toContain('col-start-2');
  });

  it('centres the icon on the first text line, also when the note wraps', () => {
    // A line-box-tall slot (1lh) at the start: one rule for one and several lines.
    const markup = renderToStaticMarkup(
      <InlineNote tone="attention">Two lines that wrap</InlineNote>,
    );
    expect(markup).toContain('items-start');
    expect(markup).toContain('flex h-[1lh] shrink-0 items-center');
    expect(markup).not.toContain('mt-0.5');
  });
});
