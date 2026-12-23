import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../../i18n';
import { deriveHandoff, type HandoffModel } from './deriveHandoff';
import { handoffCommitVariants, handoffStates, type HandoffCase } from './handoff.stories-support';

const t = createSpecFlowI18n('en').t;

/** The record as it reads, row by row. */
function rows(model: HandoffModel) {
  const { next, commit } = model;

  return {
    mark: model.mark,
    row1: [`${model.step} · ${model.result}`, model.secondary].filter(Boolean).join(' / '),
    row2: commit ? [commit.sha.slice(0, 7), commit.note].filter(Boolean).join(' / ') : undefined,
    row3: next
      ? [next.handedOff ? `Handed off to ${next.label}` : next.label, next.secondary]
          .filter(Boolean)
          .join(' / ')
      : undefined,
    opens: next?.open?.kind === 'session' ? next.open.sessionId : next?.open?.kind,
    menu: model.menu.join(', '),
  };
}

const byId = (cases: readonly HandoffCase[], id: string) => {
  const input = cases.find((candidate) => candidate.id === id)?.input;
  if (!input) {
    throw new Error(`no case ${id}`);
  }

  return deriveHandoff(t, input);
};

const state = (id: string) => byId(handoffStates, id);

const both = 'specification, task';
const agent = 'Claude · Opus 5.5';

describe('deriveHandoff, every state of the hand-off record', () => {
  it.each([
    [
      '1',
      'done',
      'Implementation · Done',
      '37ca67b',
      `Handed off to Review / ${agent}`,
      's-review-1',
      both,
    ],
    [
      '2',
      'done',
      'Implementation · Done',
      '37ca67b',
      'Handed off to Review / In this session',
      undefined,
      both,
    ],
    [
      '3',
      'done',
      'Implementation · Done / Handed off to Review',
      '37ca67b',
      undefined,
      undefined,
      both,
    ],
    [
      '4',
      'done',
      'Implementation · Done / Handed back to you: Review',
      '37ca67b',
      undefined,
      undefined,
      both,
    ],
    [
      '5',
      'done',
      'Implementation · Done',
      '37ca67b',
      'Handed off to Review / anna.nowak',
      undefined,
      both,
    ],
    [
      '6',
      'blocking',
      'Implementation · Done / Handed off to Review',
      '37ca67b',
      'Returned to Implementation',
      undefined,
      both,
    ],
    [
      '7',
      'blocking',
      'Implementation · Attempt 2 ended / Returned to Implementation',
      '37ca67b',
      undefined,
      undefined,
      both,
    ],
    [
      '8',
      'blocking',
      'Review · Changes required',
      '37ca67b',
      `Handed off to Implementation / ${agent}`,
      's-implementation-3',
      both,
    ],
    [
      '9',
      'waiting',
      'Implementation · Proposed: Done / Waiting for your confirmation',
      '37ca67b',
      undefined,
      undefined,
      both,
    ],
    [
      '9b',
      'waiting',
      'Implementation · Proposed: done / Waiting for your confirmation',
      '37ca67b',
      undefined,
      undefined,
      both,
    ],
    [
      '10',
      'blocking',
      'Implementation · Result rejected / Proposed: Done',
      '37ca67b',
      undefined,
      undefined,
      both,
    ],
    [
      '11',
      'done',
      'Implementation · Done / Task workflow completed',
      '37ca67b',
      'Specification',
      'specification',
      'task',
    ],
    [
      '12',
      'ended',
      'Implementation · Abandoned / Task workflow abandoned',
      '37ca67b',
      'Specification',
      'specification',
      'task',
    ],
    [
      '13',
      'continues',
      'Implementation · attempt 2',
      undefined,
      `Goes on in another session / ${agent}`,
      's-implementation-2b',
      both,
    ],
    [
      '14',
      'ended',
      'Implementation · Attempt 2 ended / Ended without a result',
      undefined,
      undefined,
      undefined,
      both,
    ],
    [
      '15',
      'done',
      'Implementation · Done',
      '37ca67b',
      `Handed off to Review / ${agent}`,
      's-review-1',
      both,
    ],
    [
      '17',
      'ended',
      'Implementation · Attempt 2 ended / History could not be read',
      undefined,
      undefined,
      undefined,
      both,
    ],
    [
      '17b',
      'ended',
      'Implementation · Attempt 2 ended / This attempt is not in the history',
      undefined,
      undefined,
      undefined,
      both,
    ],
    [
      '18',
      'ended',
      'Implementation · Attempt 2 ended / Specification archived',
      undefined,
      undefined,
      undefined,
      both,
    ],
  ] as const)('%s', (id, mark, row1, row2, row3, opens, menu) => {
    expect(rows(state(id))).toEqual({ mark, row1, row2, row3, opens, menu });
  });

  it('has a case for every state, and 16 (history not read yet) has no record', () => {
    expect(handoffStates.map((entry) => entry.id.replace(/b$/, ''))).toEqual(
      Array.from({ length: 18 }, (_, index) => String(index + 1)).flatMap((id) =>
        id === '9' || id === '17' ? [id, id] : [id],
      ),
    );
    expect(handoffStates.find((entry) => entry.id === '16')?.input).toBeUndefined();
  });

  it('17b: an attempt left out of a long history is older than it, not missing from it', () => {
    const input = handoffStates.find((entry) => entry.id === '17b')!.input!;
    if (input.history.state !== 'read') {
      throw new Error('17b reads the history');
    }

    const { history } = input.history;
    const secondaryOf = (items: typeof history.items) =>
      deriveHandoff(t, {
        ...input,
        history: { state: 'read', history: { ...history, items, truncated: true } },
      }).secondary;

    expect(secondaryOf(history.items)).toBe('This attempt is older than the history shown');
    // An earlier attempt of the step is shown, so this one was not left out for its age.
    const earlier = { ...history.items[0]!, step: input.attempt.stepId, attempt: 1 };
    expect(secondaryOf([...history.items, earlier])).toBe('This attempt is not in the history');
  });

  it('9: a result waiting for confirmation is proposed, never accepted-looking', () => {
    const model = state('9');

    expect(model.mark).toBe('waiting');
    expect(`${model.step} · ${model.result}`).not.toBe('Implementation · Done');
    expect(model.result).toBe('Proposed: Done');
    expect(model.next).toBeUndefined();
  });

  it('9b: pending is read from the missing target, not from the label', () => {
    const model = state('9b');

    expect(model.mark).toBe('waiting');
    expect(model.result).toBe('Proposed: done');
    expect(model.secondary).toBe('Waiting for your confirmation');
  });

  it('13: the attempt did not end, it goes on in another Session', () => {
    const model = state('13');

    expect(model.mark).not.toBe('ended');
    expect(JSON.stringify(model)).not.toMatch(/ended/i);
    expect(model.next?.open).toEqual({ kind: 'session', sessionId: 's-implementation-2b' });
  });

  it('names the next step once: row 3 when it names who took the work, else row 1', () => {
    for (const { id, input } of handoffStates) {
      if (!input) {
        continue;
      }

      const model = deriveHandoff(t, input);
      if (model.next?.handedOff) {
        expect(model.secondary, id).toBeUndefined();
      }

      const row1 = [model.step, model.result, model.secondary].join(' ');
      const nextStep = model.next?.handedOff ? model.next.label : undefined;
      if (nextStep) {
        expect(row1, id).not.toContain(nextStep);
      }
    }
  });

  it('never names a role in row 3 (O9)', () => {
    for (const id of ['1', '8', '13', '15']) {
      expect(JSON.stringify(state(id).next), id).not.toMatch(/Reviewer|Implementer/);
    }
  });
});

describe('deriveHandoff, the commit row variants', () => {
  it.each([
    ['C1', '37ca67b / Committed by you', false],
    ['C2', '37ca67b / Work in progress, not verified', true],
    ['C3', '37ca67b / Only SpecFlow records', false],
    ['C4', undefined, false],
  ] as const)('%s', (id, row2, attention) => {
    const model = byId(handoffCommitVariants, id);

    expect(rows(model).row2).toBe(row2);
    expect(model.commit?.attention ?? false).toBe(attention);
  });

  it('keeps the full sha for the viewer, shows the short one', () => {
    expect(state('1').commit?.sha).toBe('37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7');
  });

  it('says where an interrupted or suspended attempt stopped', () => {
    expect(byId(handoffCommitVariants, 'C2').secondary).toBe('Interrupted before a result');
    expect(byId(handoffCommitVariants, 'C3').secondary).toBe('Suspended before a result');
  });

  it('says it in Polish too', () => {
    const pl = createSpecFlowI18n('pl').t;
    const input = handoffStates.find((entry) => entry.id === '3')!.input!;
    const model = deriveHandoff(pl, input);

    expect(model.secondary).toBe('Przekazano do: Review');
    expect(deriveHandoff(pl, handoffStates.find((entry) => entry.id === '9')!.input!).result).toBe(
      'Proponowany wynik: Done',
    );
  });
});
