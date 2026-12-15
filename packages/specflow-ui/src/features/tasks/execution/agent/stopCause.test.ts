import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { stopCauseText } from './stopCause';

const now = Date.parse('2026-12-15T10:00:00.000Z');

describe('stopCauseText', () => {
  it('words every cause in both languages', () => {
    const causes = [
      'owner-stopped',
      'runtime-interrupted',
      'process-stopped',
      'interrupted',
      'provider-auth',
      'provider-error',
      'failed',
      'no-result',
    ] as const;
    for (const language of ['en', 'pl'] as const) {
      const t = createSpecFlowI18n(language).t;
      for (const cause of [
        ...causes.map((c) => ({ cause: c })),
        { cause: 'provider-limit' as const },
      ]) {
        const text = stopCauseText(t, cause, language, now);
        expect(text.short).not.toContain('stopCause');
        expect(text.sentence).not.toContain('stopCause');
      }
    }
  });
  it('names the limit kind, and its reset only while it is ahead', () => {
    const t = createSpecFlowI18n('en').t;
    const limit = (resetsAt: string) =>
      stopCauseText(t, { cause: 'provider-limit', limit: { kind: 'rate', resetsAt } }, 'en', now);
    expect(limit('2026-12-15T09:00:00.000Z')).toEqual({
      short: 'Stopped: rate limit reached',
      sentence: "The agent stopped because the provider's rate limit was reached.",
    });
    expect(limit('2026-12-15T12:00:00.000Z').reset).toMatch(/^The limit resets at /);
    expect(stopCauseText(t, { cause: 'no-result' }, 'en', now).sentence).toBe(
      'The agent stopped without proposing a result.',
    );
  });
});
