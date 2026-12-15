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
      'provider-limit',
      'native-resume-refused',
      'native-session-unavailable',
    ] as const;
    for (const language of ['en', 'pl'] as const) {
      const t = createSpecFlowI18n(language).t;
      for (const cause of causes) {
        for (const provider of [undefined, 'Claude']) {
          const { text } = stopCauseText(t, { cause }, language, now, provider);
          expect(text).not.toContain('stopCause');
          expect(text).not.toContain('{{');
        }
      }
    }
  });
  it('says a refused resume as the provider not resuming, never as a lost conversation', () => {
    const en = createSpecFlowI18n('en').t;
    const pl = createSpecFlowI18n('pl').t;
    const refused = { cause: 'native-resume-refused' } as const;
    expect(stopCauseText(en, refused, 'en', now, 'Antigravity').text).toBe(
      'Antigravity did not resume the conversation.',
    );
    expect(stopCauseText(pl, refused, 'pl', now, 'Antigravity').text).toBe(
      'Antigravity nie wznowił rozmowy.',
    );
  });
  it('names the provider when it is known, the short form without it', () => {
    const en = createSpecFlowI18n('en').t;
    const pl = createSpecFlowI18n('pl').t;
    const usage = { cause: 'provider-limit', limit: { kind: 'usage' } } as const;
    const rate = { cause: 'provider-limit', limit: { kind: 'rate' } } as const;
    expect(stopCauseText(en, usage, 'en', now, 'Claude').text).toBe(
      'Claude reached its usage limit.',
    );
    expect(stopCauseText(pl, usage, 'pl', now, 'Claude').text).toBe(
      'Osiągnięto limit użycia Claude.',
    );
    expect(stopCauseText(en, rate, 'en', now, 'Codex').text).toBe('Codex reached its rate limit.');
    expect(stopCauseText(pl, rate, 'pl', now, 'Codex').text).toBe(
      'Osiągnięto limit częstotliwości żądań Codex.',
    );
    expect(stopCauseText(en, usage, 'en', now).text).toBe('Usage limit reached.');
    expect(stopCauseText(en, { cause: 'provider-error' }, 'en', now, 'Codex').text).toBe(
      'Codex reported an error.',
    );
    expect(stopCauseText(en, { cause: 'owner-stopped' }, 'en', now, 'Claude').text).toBe(
      'Stopped by you.',
    );
    expect(stopCauseText(pl, { cause: 'owner-stopped' }, 'pl', now).text).toBe(
      'Zatrzymano na Twoje żądanie.',
    );
    expect(stopCauseText(en, { cause: 'interrupted' }, 'en', now).text).toBe('Interrupted.');
    expect(stopCauseText(pl, { cause: 'interrupted' }, 'pl', now).text).toBe('Przerwano.');
  });
  it('says the reset only while it is ahead', () => {
    const t = createSpecFlowI18n('en').t;
    const limit = (resetsAt: string) =>
      stopCauseText(t, { cause: 'provider-limit', limit: { kind: 'rate', resetsAt } }, 'en', now);
    expect(limit('2026-12-15T09:00:00.000Z')).toEqual({ text: 'Rate limit reached.' });
    expect(limit('2026-12-15T12:00:00.000Z').reset).toMatch(/^Limit resets /);
  });
});
