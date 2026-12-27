import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProgressDistribution } from './ProgressDistribution';

const parts = (done: number, active: number, waiting: number) =>
  [
    { tone: 'success' as const, count: done },
    { tone: 'info' as const, count: active },
    { tone: 'track' as const, count: waiting },
  ] as const;

describe('ProgressDistribution', () => {
  it('draws one segment per item, in the order and tone of its parts, as one named image', () => {
    const html = renderToStaticMarkup(
      <ProgressDistribution parts={parts(1, 1, 9)} aria-label="1 of 11 done" />,
    );
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="1 of 11 done"');
    expect(html.match(/data-progress-segment=/g)).toHaveLength(11);
    expect(html.indexOf('data-progress-segment="success"')).toBeLessThan(
      html.indexOf('data-progress-segment="info"'),
    );
    expect(html).toContain('data-progress-representation="distribution"');
  });

  it('becomes one continuous stacked bar of the same tones above 24 items', () => {
    const html = renderToStaticMarkup(
      <ProgressDistribution parts={parts(10, 5, 15)} aria-label="10 of 30 done" />,
    );
    expect(html).toContain('data-progress-representation="distribution-stacked"');
    expect(html).not.toContain('data-progress-segment=');
    expect(html).toContain(
      'data-progress-part="success" class="h-full bg-status-success" style="width:33.33',
    );
  });

  it('draws a failed item in the danger colour', () => {
    const html = renderToStaticMarkup(
      <ProgressDistribution
        parts={[
          { tone: 'success', count: 1 },
          { tone: 'danger', count: 1 },
        ]}
        aria-label="1 of 2 passed, 1 failed"
      />,
    );
    expect(html).toMatch(/data-progress-segment="danger" class="[^"]*bg-status-danger/);
  });

  it('draws nothing without items', () => {
    expect(
      renderToStaticMarkup(<ProgressDistribution parts={parts(0, 0, 0)} aria-label="none" />),
    ).toBe('');
  });
});
