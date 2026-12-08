// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { ClampedLine } from './ClampedLine';
import { NOTICE_BRIEF_SCROLL_CAP } from './SessionNoticeLayout';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** jsdom has no layout: the text's full height and the height its two lines show. */
function layout(scrollHeight: number, clientHeight: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
}

function renderLine(text: string) {
  return render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <ClampedLine text={text} label="What Review does" />
    </LocalizationProvider>,
  );
}

describe('ClampedLine', () => {
  it('offers no toggle for a text its two lines show whole', () => {
    layout(40, 40);
    renderLine('Review of the change.');

    expect(screen.getByText('Review of the change.').className).toContain('line-clamp-2');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows a cut text whole on Show more, and keeps it to two lines again on Show less', () => {
    layout(120, 40);
    renderLine('A long purpose.');

    const more = screen.getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);

    expect(screen.getByText('A long purpose.').className).not.toContain('line-clamp-2');
    const less = screen.getByRole('button', { name: 'Show less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(less);

    expect(screen.getByText('A long purpose.').className).toContain('line-clamp-2');
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  });

  it('keeps an expanded text within the notice’s cap, as a region the keyboard can scroll', () => {
    layout(120, 40);
    renderLine('A long purpose.');

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));

    const region = screen.getByRole('region', { name: 'What Review does' });
    expect(region.textContent).toBe('A long purpose.');
    expect(region.className).toContain(NOTICE_BRIEF_SCROLL_CAP);
    expect(region.tabIndex).toBe(0);
  });
});
