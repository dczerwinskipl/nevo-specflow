// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import {
  awaitingDecisionNote,
  decidedDecisionNote,
  decisionFactsOf,
  ownerDecisionNote,
  recommending,
} from '../page/noteEntries.stories-support';
import { DecideDialog } from './DecisionDialogs';
import type { ReturnBlock } from './decisionRequests';

beforeEach(() => {
  stubLayoutApis();
  // The step list scrolls its chosen option into view, which jsdom does not have.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const facts = decisionFactsOf(
  [
    { step: 'spec', title: 'Specification' },
    { step: 'solution', title: 'Solution' },
    { step: 'design', title: 'Design' },
  ],
  { kind: 'step', step: 'review', title: 'Review' },
);
/** The agent recommends an answer without going back, and one with a return to Solution. */
const staying = recommending(awaitingDecisionNote, {
  text: 'Add a Task for it.',
  reason: 'Small.',
});
const returning = recommending(
  awaitingDecisionNote,
  { text: 'Drop SAML for them.', reason: 'The design has to say it.' },
  { step: 'solution', title: 'Solution' },
);
const asked = awaitingDecisionNote.state.decision!.escalation!.eventId;

function renderDialog(entry: AgentNoteEntry, returnBlock?: ReturnBlock) {
  const onSubmit = vi.fn();
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <DecideDialog
        entry={entry}
        facts={facts}
        {...(returnBlock ? { returnBlock } : {})}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onOpenChange={() => undefined}
      />
    </LocalizationProvider>,
  );

  return onSubmit;
}

const describedBy = (control: HTMLElement) =>
  (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
const instruction = () => screen.getByRole('textbox', { name: 'What should the agent do?' });
const inPlace = () => screen.getByRole('radio', { name: /^Don’t go back/ });
const goBack = () => screen.getByRole('radio', { name: /^Go back to an earlier step/ });
const insert = () => screen.getByRole('button', { name: 'Insert the agent’s recommendation' });
const step = () => screen.getByRole('combobox', { name: 'Choose a step' });

describe('DecideDialog', () => {
  it('decides in place while an agent works, and says that a return waits for it', () => {
    renderDialog(returning, { kind: 'agent-working' });

    expect(goBack()).toHaveProperty('disabled', true);
    expect(describedBy(goBack())).toContain(
      'Going back is possible once the agent finishes its work.',
    );
    expect(inPlace().getAttribute('aria-checked')).toBe('true');
  });

  it('starts on the return the agent recommends', () => {
    const onSubmit = renderDialog(awaitingDecisionNote);

    expect(goBack()).toHaveProperty('ariaChecked', 'true');
    expect(step().textContent).toBe('Solution');
    // Asked before agents recommended an answer: there is none to insert.
    expect(screen.queryByText(/^Agent recommends/)).toBeNull();

    fireEvent.change(instruction(), { target: { value: 'Drop SAML for them.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide and go back' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: awaitingDecisionNote.note.id,
      action: 'decide',
      fields: { instruction: 'Drop SAML for them.', route: { kind: 'return', step: 'solution' } },
    });
  });

  it('starts without going back when nothing is recommended', () => {
    const onSubmit = renderDialog(ownerDecisionNote);

    expect(inPlace()).toHaveProperty('ariaChecked', 'true');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText(/recommend/i)).toBeNull();

    fireEvent.change(instruction(), { target: { value: 'Keep it.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: ownerDecisionNote.note.id,
      action: 'decide',
      fields: { instruction: 'Keep it.', route: { kind: 'in-place' } },
    });
  });

  it('asks for the instruction first and moves the focus there', () => {
    const onSubmit = renderDialog(ownerDecisionNote);
    fireEvent.click(goBack());
    fireEvent.change(instruction(), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide and go back' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(instruction());
    expect(describedBy(instruction())).toContain('Say what the agent should do.');
  });

  it('asks for the step and lets the keyboard choose it', async () => {
    const onSubmit = renderDialog(ownerDecisionNote);
    fireEvent.click(goBack());
    fireEvent.change(instruction(), { target: { value: 'Drop it.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide and go back' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(step());
    expect(step().getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(step())).toContain('Choose a step.');

    fireEvent.keyDown(step(), { key: 'ArrowDown' });
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Specification',
      'Solution',
      'Design',
    ]);
    fireEvent.keyDown(options[2]!, { key: 'Enter' });
    await waitFor(() => expect(step().textContent).toBe('Design'));
    fireEvent.click(screen.getByRole('button', { name: 'Decide and go back' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: ownerDecisionNote.note.id,
      action: 'decide',
      fields: { instruction: 'Drop it.', route: { kind: 'return', step: 'design' } },
    });
  });

  it.each([
    [
      { kind: 'confirmation', step: 'Implement', answered: false },
      'First confirm or reject the result of Implement.',
    ],
    [
      { kind: 'confirmation', step: 'Implement', answered: true },
      'Your answer to the result of Implement has to be applied first.',
    ],
    [
      { kind: 'agent-attempt', step: 'Implement' },
      'First take over the agent’s work on Implement.',
    ],
  ] as const)('says what comes first when going back is blocked (%o)', (block, reason) => {
    const onSubmit = renderDialog(awaitingDecisionNote, block);
    const blocked = screen.getByRole('radio', { name: /^Go back to an earlier step/ });

    expect(screen.getByText(reason)).toBeTruthy();
    expect(blocked).toHaveProperty('disabled', true);
    expect(inPlace()).toHaveProperty('ariaChecked', 'true');
    expect(screen.queryByRole('combobox')).toBeNull();

    fireEvent.change(instruction(), { target: { value: 'Keep it.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));
    expect(onSubmit).toHaveBeenCalledWith({
      noteId: awaitingDecisionNote.note.id,
      action: 'decide',
      fields: { instruction: 'Keep it.', route: { kind: 'in-place' } },
    });
  });

  it('inserts what the agent recommends and records it as its recommendation', () => {
    const onSubmit = renderDialog(staying);

    expect(screen.getByText('Agent recommends: Add a Task for it.')).toBeTruthy();
    expect(inPlace()).toHaveProperty('ariaChecked', 'true');
    expect(screen.getByText('Recommended').closest('label')?.textContent).toContain(
      'Don’t go back',
    );
    fireEvent.click(insert());
    expect(instruction()).toHaveProperty('value', 'Add a Task for it.');
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: staying.note.id,
      action: 'decide',
      fields: { answer: 'recommendation', escalation: asked },
    });
  });

  it('records the recommended return the same way, and its list leads with that step', async () => {
    const onSubmit = renderDialog(returning);

    expect(step().textContent).toBe('Solution');
    fireEvent.keyDown(step(), { key: 'ArrowDown' });
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringMatching(/^SolutionRecommended.*The design has to say it\./),
      'Specification',
      'Design',
    ]);
    fireEvent.keyDown(options[0]!, { key: 'Enter' });
    fireEvent.click(insert());
    fireEvent.click(screen.getByRole('button', { name: 'Decide and go back' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: returning.note.id,
      action: 'decide',
      fields: { answer: 'recommendation', escalation: asked },
    });
  });

  it.each([
    ['other words', staying, () => fireEvent.change(instruction(), { target: { value: 'Two.' } })],
    ['another route', returning, () => fireEvent.click(inPlace())],
  ])('sends the owner’s own decision after %s', (_what, entry, change) => {
    const onSubmit = renderDialog(entry);
    fireEvent.click(insert());
    change();
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: entry.note.id,
      action: 'decide',
      fields: {
        instruction: entry === staying ? 'Two.' : 'Drop SAML for them.',
        route: { kind: 'in-place' },
      },
    });
  });

  it('says why the agent recommends not going back; the reason for a step is at the step', () => {
    renderDialog(staying);
    expect(screen.getByText('Small.')).toBeTruthy();
    cleanup();

    renderDialog(returning);
    expect(screen.queryByText('The design has to say it.')).toBeNull();
  });

  const dialogOf = (
    props: Partial<Parameters<typeof DecideDialog>[0]>,
    onSubmit: () => void = vi.fn(),
  ) => (
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <DecideDialog
        entry={returning}
        facts={undefined}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onOpenChange={() => undefined}
        {...props}
      />
    </LocalizationProvider>
  );

  it('takes the recommended step when the steps arrive after it opened', () => {
    const { rerender } = render(dialogOf({}));
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(insert());

    rerender(dialogOf({ facts }));
    expect(goBack()).toHaveProperty('ariaChecked', 'true');
    expect(step().textContent).toBe('Solution');
  });

  it('keeps what the owner started with once they wrote something', () => {
    const { rerender } = render(dialogOf({}));
    fireEvent.change(instruction(), { target: { value: 'Keep it.' } });

    rerender(dialogOf({ facts }));
    expect(inPlace()).toHaveProperty('ariaChecked', 'true');
  });

  it('does not send a return that was blocked meanwhile', () => {
    const onSubmit = vi.fn();
    const { rerender } = render(dialogOf({ facts }, onSubmit));
    fireEvent.click(goBack());
    fireEvent.change(instruction(), { target: { value: 'Drop it.' } });

    rerender(
      dialogOf(
        { facts, returnBlock: { kind: 'confirmation', step: 'Review', answered: false } },
        onSubmit,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Decide and go back' }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('First confirm or reject the result of Review.')).toBeTruthy();
    expect(document.activeElement).toBe(inPlace());
  });

  it('has nothing to insert or mark when the agent recommends nothing', () => {
    renderDialog(recommending(awaitingDecisionNote, 'none'));

    expect(inPlace()).toHaveProperty('ariaChecked', 'true');
    expect(screen.queryByText(/recommend/i)).toBeNull();
  });

  it('starts empty when the decision was left to the agent', () => {
    const { decision } = decidedDecisionNote.state;
    renderDialog({
      ...decidedDecisionNote,
      state: {
        ...decidedDecisionNote.state,
        decision: { ...decision, current: { ...decision!.current!, answer: 'delegated' } },
      },
    });

    expect(instruction()).toHaveProperty('value', '');
  });

  it('changes a decision in place, starting from the instruction in force', () => {
    const onSubmit = renderDialog(decidedDecisionNote);

    expect(screen.getByRole('heading', { name: 'Change decision' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: decidedDecisionNote.note.id,
      action: 'decide',
      fields: {
        instruction: 'Keep SAML for both tenants with an allowlist of their issuers.',
        route: { kind: 'in-place' },
      },
    });
  });
});
