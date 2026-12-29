import type { ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import {
  activeWorkLook,
  changesRequestedMark,
  getTaskStatePresentation,
  readyToContinueMark,
  resolveInProgressWorkState,
  shownWorkState,
  type ShownWork,
  TASK_STATUS_IDS,
  taskStatusSupporting,
  taskToneText,
} from './statusPresentation';

describe('Task status presentation', () => {
  it('shows an agent that ended its Turn without a result as waiting for the owner’s answer', () => {
    const work = { state: 'stopped', stop: { cause: 'no-result' }, sessionId: 's' } as const;

    expect(shownWorkState(work)).toBe('waiting-for-owner');
    // Without its Session there is nowhere to answer; another cause is a stop.
    expect(shownWorkState({ state: 'stopped', stop: work.stop })).toBe('stopped');
    expect(shownWorkState({ ...work, stop: { cause: 'provider-error' } })).toBe('stopped');
    expect(shownWorkState({ state: 'stopped', sessionId: 's' })).toBe('stopped');
  });

  it('maps every presented status to one mark and tone', () => {
    const marks = Object.fromEntries(
      TASK_STATUS_IDS.map((id) => {
        const presentation = getTaskStatePresentation(id);

        return [id, [presentation.icon ?? presentation.indicator ?? null, presentation.tone]];
      }),
    );

    expect(marks).toEqual({
      draft: ['edit', 'neutral'],
      ready: ['info', 'neutral'],
      waiting: ['clock', 'neutral'],
      'in-progress': ['loader', 'info'],
      'on-hold': ['circle-pause', 'neutral'],
      blocked: ['ban', 'neutral'],
      completed: ['circle-check', 'success'],
      cancelled: ['close', 'neutral'],
      abandoned: ['close', 'neutral'],
      broken: ['circle-alert', 'danger'],
    });
  });

  it('spins the In progress loader like the DS spinner, static under reduced motion', () => {
    expect(getTaskStatePresentation('in-progress').iconClassName).toContain(
      'animate-spin motion-reduce:animate-none',
    );
  });

  it('keeps the label neutral except for danger, and never uses the attention tone', () => {
    const lines = TASK_STATUS_IDS.map((id) => taskStatusSupporting(id, id));

    expect(lines.filter((line) => line.tone).map((line) => [line.text, line.tone])).toEqual([
      ['broken', 'danger'],
    ]);
    expect(TASK_STATUS_IDS.some((id) => getTaskStatePresentation(id).tone === 'attention')).toBe(
      false,
    );
    expect(taskStatusSupporting('ready', 'Ready')).toEqual({ text: 'Ready', indicator: 'info' });
    expect(taskStatusSupporting('cancelled', 'Cancelled').textClassName).toBe('text-content-muted');
  });

  it('keeps the mark slot of a Task without a status, so its label lines up', () => {
    expect(taskStatusSupporting(undefined, 'Ready')).toEqual({ text: 'Ready', reserveMark: true });
  });

  it('asserts an unknown status id in development instead of presenting it', () => {
    expect(() => getTaskStatePresentation('something-new')).toThrow(/something-new/);
  });

  it.each([
    ['working', 'workflowExecution.now.activeWorks.state.working', undefined],
    ['stopping', 'workflowExecution.now.activeWorks.state.stopping', undefined],
    [
      'waiting-for-owner',
      'workflowExecution.now.activeWorks.state.waiting-for-owner',
      taskToneText.attention,
    ],
    [
      'awaiting-confirmation',
      'workflowExecution.now.activeWorks.state.awaiting-confirmation',
      taskToneText.attention,
    ],
    ['stopped', 'workflowExecution.now.activeWorks.state.stopped', taskToneText.attention],
    [
      'outcome-unknown',
      'workflowExecution.now.activeWorks.state.outcome-unknown',
      taskToneText.attention,
    ],
    ['owner-working', 'workflowExecution.now.activeWorks.state.owner-working', undefined],
  ] as readonly (readonly [ActiveWorkState, string, string | undefined])[])(
    'resolves active work state %s from the single presentation model',
    (workState, expectedKey, expectedTone) => {
      const t = ((key: string) => key) as unknown as TFunction;
      const result = resolveInProgressWorkState(
        {
          statusId: 'in-progress',
          runState: 'ready',
          changesRequested: true,
          work: { state: workState },
        },
        t,
      );

      expect(result).toEqual({
        mark: activeWorkLook[workState].mark,
        text: expectedKey,
        ...(expectedTone ? { tone: expectedTone } : {}),
      });
    },
  );

  it('says which answer to the result is saved, and that a refused one is decided again', () => {
    const t = ((key: string) => key) as unknown as TFunction;
    const text = (work: ShownWork) =>
      resolveInProgressWorkState({ statusId: 'in-progress', work }, t)?.text;

    expect(text({ state: 'answer-saved', answer: { state: 'saved', decision: 'reject' } })).toBe(
      'workflowExecution.answer.saved.reject',
    );
    // It only waits: the neutral clock, never the eye that asks the owner to look.
    expect(activeWorkLook['answer-saved']).toEqual({
      mark: { icon: 'clock', className: 'text-content-secondary' },
      tone: 'neutral',
    });
    expect(
      text({
        state: 'awaiting-confirmation',
        answer: {
          state: 'needs-review',
          decision: 'confirm',
          reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'Changed.' },
        },
      }),
    ).toBe('workflowExecution.answer.again');
  });

  it('gives changesRequested precedence over readyToContinue when no active work is open', () => {
    const t = ((key: string) => key) as unknown as TFunction;
    expect(
      resolveInProgressWorkState(
        { statusId: 'in-progress', runState: 'ready', changesRequested: true },
        t,
      ),
    ).toEqual({
      mark: changesRequestedMark,
      text: 'workflowExecution.nowGrammar.changesRequested',
      tone: taskToneText.attention,
    });

    expect(
      resolveInProgressWorkState(
        { statusId: 'in-progress', runState: 'ready', changesRequested: false },
        t,
      ),
    ).toEqual({
      mark: readyToContinueMark,
      text: 'taskOverview.row.readyToContinue',
    });

    expect(
      resolveInProgressWorkState(
        { statusId: 'waiting', runState: 'ready', changesRequested: true },
        t,
      ),
    ).toBeUndefined();
  });
});
