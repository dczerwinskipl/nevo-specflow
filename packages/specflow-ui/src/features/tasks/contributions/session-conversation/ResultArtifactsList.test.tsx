// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { ResultArtifactsList } from '../../execution/agent/ResultArtifactsList';

afterEach(cleanup);

describe('ResultArtifactsList', () => {
  it('shows the exact total count and expands all artifacts on demand', () => {
    const onOpenDocument = vi.fn((_path: string) => true);
    render(
      <StoryLocalization locale="en">
        <ResultArtifactsList
          artifacts={['a.md', 'b.md', 'c.md', 'd.md', 'e.md']}
          openDocumentFor={(path) => (path === 'e.md' ? () => onOpenDocument(path) : undefined)}
        />
      </StoryLocalization>,
    );

    expect(screen.getByRole('region', { name: 'Files it hands over (5)' })).toBeTruthy();
    expect(screen.getByText('a.md')).toBeTruthy();
    expect(screen.getByText('c.md')).toBeTruthy();
    expect(screen.queryByText('d.md')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show all (5)' }));
    expect(screen.getByText('d.md')).toBeTruthy();
    expect(screen.getByText('e.md')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'e.md' }));
    expect(onOpenDocument).toHaveBeenCalledWith('e.md');

    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.queryByText('e.md')).toBeNull();
  });
});
