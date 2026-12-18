import { describe, expect, it } from 'vitest';

import { summarizeTaskDocument } from './task-summary';

describe('summarizeTaskDocument', () => {
  it('derives the summary from task.md body prose and strips the leading title heading', () => {
    expect(summarizeTaskDocument('# Token exchange\n\nImplement **OAuth** token exchange.')).toBe(
      'Implement OAuth token exchange.',
    );
  });

  it('returns null when task.md is missing or has no body prose beyond the heading', () => {
    expect(summarizeTaskDocument('# Token exchange\n')).toBeNull();
    expect(summarizeTaskDocument(undefined)).toBeNull();
  });
});
