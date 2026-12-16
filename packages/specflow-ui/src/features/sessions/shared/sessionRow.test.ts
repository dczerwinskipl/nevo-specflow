import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n/i18n';
import { sessionAgentFact, sessionRowFacts, sessionRowStatus } from './sessionRow';

const pl = createSpecFlowI18n('pl').t;
const en = createSpecFlowI18n('en').t;
const now = Date.parse('2026-11-08T12:00:00.000Z');
const claude = {
  providerId: 'claude',
  providerTitle: 'Claude',
  modelId: 'claude-opus-4-1',
  modelTitle: 'Opus 4.1',
};

describe('Session row facts', () => {
  it('names the model visibly and the provider with the model for assistive technology', () => {
    expect(sessionAgentFact(claude, pl)).toEqual({
      text: 'Opus 4.1',
      accessibleText: 'Claude, model Opus 4.1',
      maxWidth: '16rem',
      column: 'secondary',
    });
    expect(sessionAgentFact(claude, en)).toMatchObject({
      accessibleText: 'Claude, model Opus 4.1',
      column: 'secondary',
    });
  });

  it('falls back to the raw model id, then to the provider title or id', () => {
    // A provider or model no longer listed: no titles from the Runtime.
    expect(sessionAgentFact({ providerId: 'retired', modelId: 'model-x' }, pl)).toEqual({
      text: 'model-x',
      accessibleText: 'retired, model model-x',
      maxWidth: '16rem',
      column: 'secondary',
    });
    expect(sessionAgentFact({ providerId: 'claude', providerTitle: 'Claude' }, pl)).toEqual({
      text: 'Claude',
      maxWidth: '16rem',
      column: 'secondary',
    });
    expect(sessionAgentFact({ providerId: 'retired' }, pl)).toEqual({
      text: 'retired',
      maxWidth: '16rem',
      column: 'secondary',
    });
  });

  it('orders what it works on, the agent and the age, omitting every absent fact', () => {
    const lastActivityAt = '2026-11-08T11:55:00.000Z';
    const text = (facts: ReturnType<typeof sessionRowFacts>) =>
      facts.map((fact) => (typeof fact === 'string' ? fact : fact.text));
    expect(
      text(sessionRowFacts({ lastActivityAt, agent: claude, kind: 'Zadanie' }, pl, now, 'pl')),
    ).toEqual(['Zadanie', 'Opus 4.1', '5 minut temu']);
    // Several Tasks: how many, with the association for assistive technology.
    const several = sessionRowFacts(
      { lastActivityAt, agent: claude, kind: 'Zadanie', taskCount: 3 },
      pl,
      now,
      'pl',
    );
    expect(text(several)).toEqual(['3 zadania', 'Opus 4.1', '5 minut temu']);
    expect(several[0]).toMatchObject({ accessibleText: 'Powiązana z 3 zadaniami' });
    // A Task's own screen implies the Task: a Session of just this Task gives the agent and the age.
    expect(
      text(sessionRowFacts({ lastActivityAt, agent: claude, taskCount: 1 }, pl, now, 'pl')),
    ).toEqual(['Opus 4.1', '5 minut temu']);
    // One linked to several Tasks still says how many there, with its accessible text.
    const ownSeveral = sessionRowFacts(
      { lastActivityAt, agent: claude, taskCount: 3 },
      pl,
      now,
      'pl',
    );
    expect(text(ownSeveral)).toEqual(['3 zadania', 'Opus 4.1', '5 minut temu']);
    expect(ownSeveral[0]).toMatchObject({ accessibleText: 'Powiązana z 3 zadaniami' });
    expect(sessionRowFacts({ agent: undefined, kind: 'Doraźna' }, pl, now, 'pl')).toEqual([
      { text: 'Doraźna', column: 'subline' },
    ]);
  });
});

describe('Session row status', () => {
  it('shows effective readiness only, a sign-in muted and naming the provider', () => {
    expect(sessionRowStatus('ready', claude, pl)).toBeUndefined();
    expect(sessionRowStatus('busy', claude, pl)).toMatchObject({ text: 'Aktywna', tone: 'info' });
    expect(sessionRowStatus('requiresAttention', claude, pl)).toMatchObject({
      text: 'Wymaga uwagi',
      tone: 'attention',
      icon: 'triangle-alert',
    });
    expect(sessionRowStatus('authenticationRequired', claude, pl)).toEqual({
      text: 'Claude: wymagane ponowne logowanie',
      textClassName: 'text-content-muted',
    });
    expect(sessionRowStatus('authenticationRequired', { providerId: 'codex' }, en)).toEqual({
      text: 'codex: sign-in required',
      textClassName: 'text-content-muted',
    });
    expect(sessionRowStatus('unknown', claude, pl)).toEqual({
      text: 'Niezweryfikowana dostępność',
      textClassName: 'text-content-muted',
    });
    expect(sessionRowStatus('unavailable', claude, pl)).toEqual({
      text: 'Niedostępna',
      textClassName: 'text-content-muted',
    });
  });
});
