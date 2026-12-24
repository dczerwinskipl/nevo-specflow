// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnswerFindingRequest, Finding } from '@nevo/specflow-contracts/workflow';
import { ApiError } from '../../../../api';
import { refusal } from '../../authoring/authoring.test-support';
import { agentActor, agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';
import {
  fifteenFindings,
  runFindings,
  withAnswers,
  you,
  yourWorkWithFindings,
} from './findings.stories-support';
import { Screen, onOpenFindings, openMenu, show } from './findings.test-support';

afterEach(cleanup);

const lostResponse = () =>
  new ApiError({
    operation: 'workflow.findings-answer',
    kind: 'network',
    outcome: 'unknown',
    retryable: true,
  });
const at = (minute: number) => `2026-12-22T09:${String(minute).padStart(2, '0')}:00.000Z`;
const subject = { kind: 'task' as const, specId: SPEC, taskId: TASK };
/** The Runtime's side: it saves answers of the attempt, unless a test makes it refuse. */
function runtime(findings: readonly Finding[] = fifteenFindings) {
  const state = { projection: yourWorkWithFindings(findings), minute: 30 };
  const set = (next: readonly Finding[]) => {
    state.projection = yourWorkWithFindings(next);
  };

  const answerFinding = vi.fn<WorkflowExecutionApi['answerFinding']>((_subject, input) => {
    const open = state.projection.findings!.open.map((finding) =>
      finding.id === input.finding ? { ...finding, answers: [] } : finding,
    );
    state.minute += 1;
    set(withAnswers(open, input.answer ? { [input.finding]: saved(input, state.minute) } : {}));

    return Promise.resolve({
      subject,
      finding: state.projection.findings!.open.find(({ id }) => id === input.finding)!,
    });
  });

  return { state, set, answerFinding, read: () => state.projection };
}

const saved = ({ answer }: AnswerFindingRequest, minute: number) => ({
  at: at(minute),
  ...(answer?.kind === 'disputed'
    ? { disputed: answer.text }
    : { fixed: answer?.text ?? (true as const) }),
});
const row = (id: string) => document.querySelector<HTMLElement>(`[data-finding="${id}"]`)!;
const action = (name: string) => screen.findByRole('button', { name });
const change = async (id: string, item: string) => {
  fireEvent.keyDown(await action(`Change answer: ${id}`), { key: 'Enter' });
  fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: item }));
};

/** Opened for one finding: it takes the focus once it is there, which would dismiss a menu. */
const led = (id: string) => waitFor(() => expect(document.activeElement).toBe(row(id)));
const showAll = () => fireEvent.click(screen.getByRole('radio', { name: 'All' }));
const summary = () => document.querySelector('[data-answer-summary] [role="status"]')!.textContent;
const type = (dialog: HTMLElement, name: RegExp, value: string) =>
  fireEvent.change(within(dialog).getByRole('textbox', { name }), { target: { value } });

describe('answering findings in the person’s own step', () => {
  it('marks one fixed at once: it leaves the list, the next one takes the focus', async () => {
    const { answerFinding, read } = runtime();
    show('screen', read, { answerFinding });
    await action('Mark as fixed: F1');
    expect(summary()).toBe('Need an answer 15 (5 blocking)Saved answers 0');

    fireEvent.click(await action('Mark as fixed: F1'));
    await waitFor(() => expect(row('F1')).toBeNull());
    expect(answerFinding).toHaveBeenCalledWith(
      { specId: SPEC, taskId: TASK },
      {
        ...{ step: 'implement', attempt: 2, finding: 'F1' },
        ...{ answer: { kind: 'addressed' }, expectedAt: null },
      },
    );
    expect(summary()).toBe('Need an answer 14 (4 blocking)Saved answers 1');
    const next = await action('Mark as fixed: F2');
    await waitFor(() => expect(document.activeElement).toBe(next));
    showAll();
    expect(row('F1').textContent).toMatch(/To be verified · fixed by you, Dec 22/);
  });

  it('asks for a reason to dispute, then sends it', async () => {
    const { answerFinding, read } = runtime();
    show('screen', read, { answerFinding });
    fireEvent.click(await action('Dispute: F2'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    expect(within(dialog).getByText('Give a reason.')).toBeTruthy();
    expect(answerFinding).not.toHaveBeenCalled();

    type(dialog, /Reason/, ' Allowed by D3. ');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(answerFinding.mock.calls[0]![1].answer).toEqual({
      kind: 'disputed',
      text: 'Allowed by D3.',
    });
    showAll();
    expect(row('F2').textContent).toContain('Disputed by you');
  });

  it('adds a note to a fix and removes the answer again, over the one it saw', async () => {
    const { answerFinding, read } = runtime(
      withAnswers(fifteenFindings, { F1: { at: at(1), fixed: true } }),
    );
    show(<Screen named={[['F1']]} />, read, { answerFinding });
    await led('F1');
    await change('F1', 'Add a note');
    const dialog = await screen.findByRole('dialog');
    type(dialog, /What you changed/, 'One refresh per session.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(row('F1').textContent).toContain('One refresh per session.'));
    expect(answerFinding.mock.calls[0]![1]).toMatchObject({
      answer: { kind: 'addressed', text: 'One refresh per session.' },
      expectedAt: at(1),
    });

    await change('F1', 'Remove your answer');
    await action('Mark as fixed: F1');
    expect(answerFinding.mock.calls[1]![1]).toMatchObject({ answer: null, expectedAt: at(31) });
  });

  it('never offers to remove an answer of an attempt that ended', async () => {
    const earlier = { step: 'implement', attempt: 1, sequence: 1 };
    const { read } = runtime(
      withAnswers(fifteenFindings, { F1: { at: at(1), fixed: true } }, you, earlier),
    );
    show(<Screen named={[['F1']]} />, read);
    await led('F1');
    fireEvent.keyDown(await action('Change answer: F1'), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Dispute' })).toBeTruthy();
    expect(within(menu).queryByRole('menuitem', { name: 'Remove your answer' })).toBeNull();
  });

  it('offers nothing before the step starts, and says in the menu what to do first', async () => {
    show('screen', { ...taskWorkflowProjection('ready-agent'), findings: runFindings() });
    const menu = await openMenu('F2');

    expect(screen.queryByRole('button', { name: /^Mark as fixed/ })).toBeNull();
    expect(
      within(menu).getByRole('menuitem', { name: 'Mark as fixed' }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(within(menu).getByText(/start Implementation yourself first/)).toBeTruthy();
  });

  it('offers nothing in an agent’s step, where the person’s answers stay readable', async () => {
    const findings = withAnswers(fifteenFindings, { F1: { at: at(1), fixed: 'Locked.' } });
    show('screen', {
      ...agentAttemptProjection('working'),
      findings: runFindings(findings),
    });

    expect(await screen.findByText(/^· fixed by you, Dec 22/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Change answer|Mark as fixed)/ })).toBeNull();
    expect(document.querySelector('[data-answer-summary]')).toBeNull();
  });

  it('shows the dispute of an agent first and the person’s own answer under it', async () => {
    const step = 'implement';
    const mine = withAnswers(fifteenFindings, { F1: { at: at(1), fixed: 'Locked.' } }, you, {
      ...{ step, attempt: 1, sequence: 1 },
    });
    const { read } = runtime(
      withAnswers(mine, { F1: { at: at(9), disputed: 'One process only.' } }, agentActor, {
        ...{ step, attempt: 1, sequence: 2 },
      }),
    );
    show(<Screen named={[['F1']]} />, read);
    await action('Hide details of F1');

    expect(row('F1').textContent).toMatch(
      /Disputed by the agent · .*: One process only\..*Fixed by you · .*: Locked\./,
    );
  });
});

describe('what still needs the person', () => {
  it('lists it first; the answered ones come with All', async () => {
    const { read } = runtime(
      withAnswers(fifteenFindings, {
        F1: { at: at(1), fixed: true },
        F2: { at: at(2), disputed: 'Allowed by D3.' },
      }),
    );
    show('screen', read);

    await action('Mark as fixed: F3');
    expect(row('F1')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    expect(row('F1')).toBeTruthy();
    expect(row('F2')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Need an answer' }));
    expect(row('F1')).toBeNull();
  });

  it('says when everything is answered and what comes next', async () => {
    const { read } = runtime(
      withAnswers(
        fifteenFindings,
        Object.fromEntries(fifteenFindings.map(({ id }) => [id, { at: at(1), fixed: true }])),
      ),
    );
    show('screen', read);

    expect(await screen.findByText(/every finding has an answer\. Finish the step/)).toBeTruthy();
    expect(row('F1')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Need an answer' }));
    expect(screen.getByText('No finding needs an answer from you now.')).toBeTruthy();
  });
});

describe('an answer that is not saved', () => {
  it('tells at the row that another answer was saved meanwhile, and shows that one', async () => {
    const { set, read } = runtime();
    const answerFinding = vi.fn(() => {
      set(withAnswers(fifteenFindings, { F1: { at: at(31), disputed: 'Not a problem.' } }));

      return Promise.reject(refusal('WORKFLOW_STATE_CONFLICT'));
    });
    show('screen', read, { answerFinding });
    fireEvent.click(await action('Mark as fixed: F1'));

    expect(await within(row('F1')).findByRole('alert')).toBeTruthy();
    expect(row('F1').textContent).toMatch(/Disputed by you.*changed elsewhere in the meantime/);
    await action('Change answer: F1');
  });

  it('drops the lost response at the row once the answer turns out to be saved', async () => {
    const { set, answerFinding, read } = runtime();
    answerFinding.mockImplementationOnce(() => Promise.reject(lostResponse()));
    const { client } = show('screen', read, { answerFinding });
    fireEvent.click(await action('Mark as fixed: F1'));
    expect((await within(row('F1')).findByRole('alert')).textContent).toContain('may not be saved');

    set(withAnswers(fifteenFindings, { F1: { at: at(31), fixed: true } }));
    await client.invalidateQueries({ queryKey: ['specifications'] });

    await waitFor(() => expect(row('F1')).toBeNull());
    showAll();
    await action('Change answer: F1');
    expect(within(row('F1')).queryByRole('alert')).toBeNull();
  });

  it('keeps the typed text over a newer answer, and replaces that one only once it is shown', async () => {
    const { state, set, answerFinding, read } = runtime();
    answerFinding.mockImplementationOnce(() => {
      set(withAnswers(fifteenFindings, { F1: { at: at(31), fixed: 'Done on the phone.' } }));

      return Promise.reject(refusal('WORKFLOW_STATE_CONFLICT'));
    });
    state.minute = 40;
    show('screen', read, { answerFinding });
    fireEvent.click(await action('Dispute: F1'));
    const dialog = await screen.findByRole('dialog');
    type(dialog, /Reason/, 'Allowed by D3.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));

    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'Save again to replace it with yours.',
    );
    expect(dialog.textContent).toContain('Done on the phone.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(answerFinding.mock.calls.map(([, input]) => input.expectedAt)).toEqual([null, at(31)]);
    expect(answerFinding.mock.calls[1]![1].answer).toEqual({
      kind: 'disputed',
      text: 'Allowed by D3.',
    });
  });

  it('shows a newer answer of another device after a lost response, before it can be replaced', async () => {
    const { set, answerFinding, read } = runtime();
    answerFinding.mockImplementationOnce(() => {
      set(withAnswers(fifteenFindings, { F1: { at: at(31), fixed: 'Done on the phone.' } }));

      return Promise.reject(lostResponse());
    });
    const { client } = show('screen', read, { answerFinding });
    fireEvent.click(await action('Dispute: F1'));
    const dialog = await screen.findByRole('dialog');
    type(dialog, /Reason/, 'Allowed by D3.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    await within(dialog).findByRole('alert');
    await client.invalidateQueries({ queryKey: ['specifications'] });

    await waitFor(() => expect(dialog.textContent).toContain('Done on the phone.'));
    expect(within(dialog).getByRole('alert').textContent).toContain(
      'Save again to replace it with yours.',
    );
  });

  it('closes the dialog once the answer whose response was lost turns out to be saved', async () => {
    const { set, answerFinding, read } = runtime();
    answerFinding.mockImplementationOnce(() => {
      // The connection is gone: what the server holds is read only after it is back.
      return Promise.reject(lostResponse());
    });
    const { client } = show('screen', read, { answerFinding });
    fireEvent.click(await action('Dispute: F1'));
    const dialog = await screen.findByRole('dialog');
    type(dialog, /Reason/, 'Allowed by D3.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('may not be saved');

    set(withAnswers(fifteenFindings, { F1: { at: at(31), disputed: 'Allowed by D3.' } }));
    await client.invalidateQueries({ queryKey: ['specifications'] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(answerFinding).toHaveBeenCalledOnce();
    await waitFor(() => expect(row('F1')).toBeNull());
  });

  it('keeps what was typed after a lost response, and saves it over the answer that was stored', async () => {
    const { set, answerFinding, read } = runtime();
    answerFinding.mockImplementationOnce(() => Promise.reject(lostResponse()));
    const { client } = show('screen', read, { answerFinding });
    fireEvent.click(await action('Dispute: F1'));
    const dialog = await screen.findByRole('dialog');
    type(dialog, /Reason/, 'Allowed by D3.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    await within(dialog).findByRole('alert');
    type(dialog, /Reason/, 'Allowed by D3 until May.');

    set(withAnswers(fifteenFindings, { F1: { at: at(31), disputed: 'Allowed by D3.' } }));
    await client.invalidateQueries({ queryKey: ['specifications'] });
    await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
    type(dialog, /Reason/, 'Allowed by D3.');
    expect(screen.queryByRole('dialog')).toBe(dialog);
    type(dialog, /Reason/, 'Allowed by D3 until May.');

    // Lost again: the answer shown is still the person's own first one.
    answerFinding.mockImplementationOnce(() => Promise.reject(lostResponse()));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('did not respond');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Dispute' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(answerFinding.mock.calls[2]![1]).toMatchObject({
      answer: { kind: 'disputed', text: 'Allowed by D3 until May.' },
      expectedAt: at(31),
    });
  });

  it('gives the focus to the next one when a later read takes the row away', async () => {
    const { set, read } = runtime();
    const { client } = show('screen', read);
    (await action('Mark as fixed: F1')).focus();
    (await action('Mark as fixed: F2')).focus();
    await new Promise((resolve) => requestAnimationFrame(resolve));

    set(withAnswers(fifteenFindings, { F2: { at: at(31), fixed: true } }));
    await client.invalidateQueries({ queryKey: ['specifications'] });

    await waitFor(() => expect(row('F2')).toBeNull());
    const next = await action('Mark as fixed: F3');
    await waitFor(() => expect(document.activeElement).toBe(next));
  });

  it.each([
    ['saved', true],
    ['not saved', false],
  ])('settles a lost response once the step ended: %s', async (_name, stored) => {
    const { state, answerFinding, read } = runtime();
    answerFinding.mockImplementationOnce(() => Promise.reject(lostResponse()));
    const { client } = show('screen', read, { answerFinding });
    fireEvent.click(await action('Mark as fixed: F1'));
    await within(row('F1')).findByRole('alert');

    state.projection = {
      ...agentAttemptProjection('working'),
      findings: runFindings(
        stored
          ? withAnswers(fifteenFindings, { F1: { at: at(31), fixed: true } })
          : fifteenFindings,
      ),
    };
    await client.invalidateQueries({ queryKey: ['specifications'] });

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Mark as/ })).toBeNull());
    const alert = within(row('F1')).queryByRole('alert')?.textContent;
    if (stored) {
      expect(alert).toBeUndefined();
    } else {
      expect(alert).toContain('ended in the meantime');
    }
  });

  it('keeps the typed text to copy once the step ended meanwhile, also when nothing was sent', async () => {
    const { state, read } = runtime();
    const { client } = show('screen', read);
    fireEvent.click(await action('Dispute: F1'));
    const dialog = await screen.findByRole('dialog');
    type(dialog, /Reason/, 'Allowed by D3.');
    state.projection = { ...agentAttemptProjection('working'), findings: runFindings() };
    await client.invalidateQueries({ queryKey: ['specifications'] });

    expect((await within(dialog).findByRole('alert')).textContent).toMatch(
      /^Not saved: .* ended in the meantime.*Copy your text/,
    );
    const field = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: /Reason/ });
    expect(field.value).toBe('Allowed by D3.');
    expect(field.readOnly).toBe(true);
    expect(within(dialog).queryByRole('button', { name: 'Dispute' })).toBeNull();
  });

  it('says at the row that the step ended, although its actions are gone', async () => {
    const { state, read } = runtime();
    const answerFinding = vi.fn(() => {
      state.projection = {
        ...agentAttemptProjection('working'),
        findings: runFindings(fifteenFindings),
      };

      return Promise.reject(refusal('WORKFLOW_ATTEMPT_MISMATCH'));
    });
    show('screen', read, { answerFinding });
    fireEvent.click(await action('Mark as fixed: F1'));

    expect((await screen.findByRole('alert')).textContent).toContain('ended in the meantime');
    expect(screen.queryByRole('button', { name: /^Mark as fixed/ })).toBeNull();
  });
});

describe('handing the answers over', () => {
  it('counts the unanswered blocking ones apart in Finish, and leads back to them', async () => {
    const { read } = runtime(
      withAnswers(fifteenFindings, {
        F1: { at: at(1), fixed: true },
        F2: { at: at(2), disputed: 'Allowed by D3.' },
      }),
    );
    const execution = show('now', read);
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    const dialog = await screen.findByRole('dialog');
    const answers = dialog.querySelector('[data-finish-answers]')!;

    expect(answers.textContent).toContain('Marked as fixed: 1, disputed: 1.');
    expect(answers.textContent).toMatch(
      /Blocking findings without an answer: 3\. They stay open, and the review must settle them/,
    );
    expect(answers.textContent).toContain('Non-blocking findings without an answer: 10.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go to the unanswered findings' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onOpenFindings.mock.lastCall).toEqual([
      [expect.arrayContaining(['F3', 'F4', 'F5', 'F6'])],
    ]);

    // Handing over is allowed; the finish carries no answer again.
    fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
    const again = await screen.findByRole('dialog');
    fireEvent.click(within(again).getByRole('button', { name: 'Finish step' }));
    await waitFor(() => expect(execution.finish).toHaveBeenCalledOnce());
    expect(vi.mocked(execution.finish).mock.calls[0]![1]).not.toHaveProperty('findings');
  });
});
