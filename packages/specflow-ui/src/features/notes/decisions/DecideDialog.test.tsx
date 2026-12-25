// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import {
  awaitingDecisionNote,
  decidedDecisionNote,
  ownerDecisionNote,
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

const facts: DecisionFacts = {
  returns: [
    { step: 'spec', title: 'Specification' },
    { step: 'solution', title: 'Solution' },
    { step: 'design', title: 'Design' },
  ],
  executor: { kind: 'step', step: 'review', title: 'Review' },
};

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
const inPlace = () => screen.getByRole('radio', { name: 'Don’t go back' });
const goBack = () => screen.getByRole('radio', { name: 'Go back to an earlier step' });
const step = () => screen.getByRole('combobox', { name: 'Choose a step' });

describe('DecideDialog', () => {
  it('starts on the return the agent recommends', () => {
    const onSubmit = renderDialog(awaitingDecisionNote);

    expect(goBack()).toHaveProperty('ariaChecked', 'true');
    expect(step().textContent).toBe('Solution (agent’s recommendation)');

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
    expect(screen.queryByText(/recommendation/)).toBeNull();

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
    ['confirmation', 'First confirm or reject the result of Implement.'],
    ['agent-attempt', 'First take over the agent’s work on Implement.'],
  ] as const)('says what to do first when going back is blocked (%s)', (kind, reason) => {
    const onSubmit = renderDialog(awaitingDecisionNote, { kind, step: 'Implement' });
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
