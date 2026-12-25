// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownDocument } from './MarkdownDocument';

const embeds = {
  owns: (src: string) => src.startsWith('chart:'),
  render: ({ alt, src }: { alt?: string; src?: string }) => (
    <figure data-src={src}>
      <input aria-label={alt} />
    </figure>
  ),
};

afterEach(cleanup);

/** The top-level blocks as `tag@source line: text or embedded address`. */
function blocksOf(source: string) {
  const { container } = render(<MarkdownDocument embeds={embeds} source={source} sourceLines />);

  return [...container.firstElementChild!.children].map(
    (block) =>
      `${block.tagName.toLowerCase()}@${block.getAttribute('data-source-line')}: ${
        block.querySelector('figure')?.dataset.src ?? block.textContent.trim()
      }`,
  );
}

describe('MarkdownDocument embeds', () => {
  it('shows an owned image alone on its line as a block outside the paragraph', () => {
    expect(blocksOf('Before.\n\n![A](chart:a@2)\n\nAfter.')).toEqual([
      'p@1: Before.',
      'div@3: chart:a@2',
      'p@5: After.',
    ]);
  });

  it('takes an owned image out of the lines of text around it', () => {
    expect(blocksOf('Before:\n![A](chart:a)\n![B](chart:b)  \n**After**\nit.')).toEqual([
      'p@1: Before:',
      'div@2: chart:a',
      'div@3: chart:b',
      'p@4: After\nit.',
    ]);
    cleanup();
    expect(blocksOf('![A](chart:a)\nafter')).toEqual(['div@1: chart:a', 'p@2: after']);
  });

  it('shows the alt text, else the address, of an owned image inside a line', () => {
    const html = renderToStaticMarkup(
      <MarkdownDocument
        embeds={embeds}
        source={'See ![Sales](chart:a) and ![](chart:b).\n\n# ![Title](chart:c)'}
      />,
    );
    expect(html).toContain('See Sales and chart:b.');
    expect(html).toContain('>Title</h1>');
    expect(html).not.toMatch(/<figure|<img/);
  });

  it('lets only owned image addresses through', () => {
    const source =
      '![x](javascript:alert(1)) ![y](data:image/png;base64,AAAA) ![z](other:1)\n\n[l](chart:a)\n\n![ok](https://example.com/a.png)';
    const html = renderToStaticMarkup(<MarkdownDocument embeds={embeds} source={source} />);
    expect(html).not.toMatch(/javascript:|data:|other:|chart:/);
    expect(html).toBe(renderToStaticMarkup(<MarkdownDocument source={source} />));
    expect(renderToStaticMarkup(<MarkdownDocument source="![A](chart:a)" />)).not.toContain(
      'chart:',
    );
  });

  it('keeps an embed mounted while the text after it arrives', () => {
    const steps = [
      '1. Step\n   ![A](chart:a)',
      '1. Step\n   ![A](chart:a)\n   more',
      // The blank line turns the items' text into paragraphs.
      '1. Step\n   ![A](chart:a)\n   more\n\n2. Next\n\n![B](chart:b)',
      '1. Step\n   ![A](chart:a)\n   more\n\n2. Next\n\n![B](chart:b)\nThe end.',
    ];
    const { rerender } = render(<MarkdownDocument embeds={embeds} source={steps[0]!} />);
    const first = screen.getByLabelText('A');
    steps.slice(1).forEach((source) => {
      rerender(<MarkdownDocument embeds={embeds} source={source} />);
      expect(screen.getByLabelText('A')).toBe(first);
    });
    const second = screen.getByLabelText('B');
    rerender(<MarkdownDocument embeds={embeds} source={`${steps[3]!}\n\nMore.`} />);
    expect(screen.getByLabelText('B')).toBe(second);
  });
});
