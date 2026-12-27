import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { outcomeCause } from './outcomeReason';

describe('outcome cause', () => {
  it('words a known failure reason itself, in the reader language, before any notice', () => {
    const error = {
      code: 'PROVIDER_FAILED',
      message: "SpecFlow could not check Claude's settings on this computer (the check timed out).",
      reason: 'claude-policy-check-failed',
    };
    expect(outcomeCause('failed', error, ['Raw notice.'], createSpecFlowI18n('pl').t)).toBe(
      'SpecFlow nie mógł sprawdzić ustawień Claude na tym komputerze. Spróbuj ponownie; jeśli to się powtarza, uruchom Runtime ponownie.',
    );
  });

  it.each(['project-busy', 'execution-workspace-unavailable', 'git-operation-in-progress'])(
    'words an agent that did not start (%s) itself, not as the generic Turn conflict',
    (reason) => {
      for (const language of ['en', 'pl'] as const) {
        const t = createSpecFlowI18n(language).t;
        const error = { code: 'TURN_CONFLICT', message: 'Runtime words.', reason };
        const said = outcomeCause('failed', error, [], t);
        expect(said).toBe(t(`managedSession.outcomeReason.${reason}` as never));
        expect(said).not.toBe(t('managedSession.outcomeReason.TURN_CONFLICT'));
        expect(said).not.toContain('outcomeReason');
      }
    },
  );

  it('words a provider limit by its kind and provider, with its reset only while it is ahead, never the notice', () => {
    const t = createSpecFlowI18n('en').t;
    const now = Date.parse('2026-12-15T10:00:00.000Z');
    const error = (resetsAt?: string) => ({
      code: 'PROVIDER_FAILED',
      message: 'Claude quota or rate limit prevented the operation.',
      reason: 'provider-limit',
      limit: { kind: 'usage' as const, ...(resetsAt ? { resetsAt } : {}) },
    });
    const context = { locale: 'en', now, provider: 'Claude' };
    expect(outcomeCause('failed', error(), ['Claude quota…'], t, context)).toBe(
      'Claude reached its usage limit.',
    );
    expect(outcomeCause('failed', error(), [], t, { locale: 'en', now })).toBe(
      'Usage limit reached.',
    );
    expect(outcomeCause('failed', error('2026-12-15T09:00:00.000Z'), [], t, context)).toBe(
      'Claude reached its usage limit.',
    );
    expect(outcomeCause('failed', error('2026-12-15T12:30:00.000Z'), [], t, context)).toMatch(
      /^Claude reached its usage limit\. Limit resets /,
    );
  });

  it("says SpecFlow's own notice of the Turn as the actual cause, before the error code", () => {
    const t = createSpecFlowI18n('en').t;
    const error = { code: 'PROCESS_STOPPED', message: 'The agent process stopped.' };
    expect(outcomeCause('interrupted', error, ['SpecFlow stopped Claude.'], t)).toBe(
      'SpecFlow stopped Claude.',
    );
    expect(outcomeCause('interrupted', error, [], t)).toBe(
      t('managedSession.outcomeReason.PROCESS_STOPPED'),
    );
  });

  it('says the recorded reason why the process ended, once, before other notices', () => {
    const t = createSpecFlowI18n('en').t;
    const detail = 'The Codex process ended before it reported a result.';
    const error = {
      code: 'PROCESS_STOPPED',
      message: 'The agent process stopped.',
      stop: { by: 'provider' as const, detail },
    };
    const lead = "The agent's process ended before it reported a result.";
    expect(outcomeCause('interrupted', error, [], t)).toBe(`${lead} ${detail}`);
    // The detail is English, so another language says who ended the process first.
    expect(outcomeCause('interrupted', error, [], createSpecFlowI18n('pl').t)).toBe(
      `Proces agenta zakończył się, zanim zgłosił wynik. ${detail}`,
    );
    const stopped = { ...error, stop: { by: 'owner' as const, detail: 'Stopped.' } };
    expect(outcomeCause('interrupted', stopped, [], createSpecFlowI18n('pl').t)).toBe(
      'Agent został zatrzymany, zanim skończył. Stopped.',
    );
    expect(outcomeCause('interrupted', error, [detail, 'Another notice.'], t)).toBe(
      `${lead} ${detail} Another notice.`,
    );
    // A process that ended for an unknown reason keeps the general words.
    expect(outcomeCause('interrupted', { ...error, stop: { by: 'unknown' } }, [], t)).toBe(
      t('managedSession.outcomeReason.PROCESS_STOPPED'),
    );
  });

  it('words a Turn the Runtime stopped itself in the UI language, not with its message', () => {
    const t = createSpecFlowI18n('pl').t;
    const error = { code: 'RUNTIME_STOPPED', message: 'Interrupted by Runtime restart.' };
    expect(outcomeCause('interrupted', error, [], t)).toBe(
      t('managedSession.outcomeReason.RUNTIME_STOPPED'),
    );
    expect(outcomeCause('interrupted', error, [], t)).not.toBe(error.message);
  });

  it("falls back to the Runtime's message, then to the outcome in plain words", () => {
    const t = createSpecFlowI18n('en').t;
    expect(
      outcomeCause('failed', { code: 'PROVIDER_FAILED', message: 'Something new.' }, [], t),
    ).toBe('Something new.');
    expect(outcomeCause('cancelled', undefined, [], t)).toBe(
      t('managedSession.outcomeReason.cancelled'),
    );
  });
});
