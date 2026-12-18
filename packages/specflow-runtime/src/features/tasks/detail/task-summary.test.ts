import { describe, expect, it } from 'vitest';

import { summarizeTaskDocument } from './task-summary';

describe('summarizeTaskDocument', () => {
  it('derives the summary from task.md body prose and strips the leading title heading', () => {
    expect(
      summarizeTaskDocument('# Token exchange\n\nImplement **OAuth** token exchange.', undefined),
    ).toBe('Implement OAuth token exchange.');
  });

  it('prefers task.md body prose over a stale legacy manifest summary', () => {
    expect(
      summarizeTaskDocument(
        '# Token exchange\n\nUpdated scope from task.md.',
        'Legacy manifest summary',
      ),
    ).toBe('Updated scope from task.md.');
  });

  it('falls back to legacy manifest summary when task.md is missing or has no body prose', () => {
    expect(summarizeTaskDocument('# Token exchange\n', 'Legacy manifest summary')).toBe(
      'Legacy manifest summary',
    );
    expect(summarizeTaskDocument(undefined, 'Legacy manifest summary')).toBe(
      'Legacy manifest summary',
    );
    expect(summarizeTaskDocument('# Token exchange\n', undefined)).toBeNull();
  });
});
