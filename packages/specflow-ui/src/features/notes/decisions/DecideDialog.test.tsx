// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { awaitingDecisionNote, decidedDecisionNote } from '../page/noteEntries.stories-support';
import type { NoteText } from '../page/useNoteText';
import { DecideDialog } from './DecisionDialogs';
import type { ReturnBlock } from './decisionRequests';

beforeEach(stubLayoutApis);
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
const text = { time: () => '11 Dec, 10:00' } as unknown as NoteText;

function renderDialog(entry: AgentNoteEntry, returnBlock?: ReturnBlock) {
  const onSubmit = vi.fn();
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <DecideDialog
        entry={entry}
        facts={facts}
        {...(returnBlock ? { returnBlock } : {})}
        text={text}
        pending={false}
        error={null}
        onSubmit={onSubmit}
        onOpenChange={() => undefined}
      />
    </LocalizationProvider>,
  );

  return onSubmit;
}

describe('DecideDialog', () => {
  it('offers the recommendation first and chosen, and says what every return does once', () => {
    const onSubmit = renderDialog(awaitingDecisionNote);
    const recommended = screen.getByRole('radio', { name: /Return to Solution.*Recommended/ });

    expect(screen.getAllByRole('radio')[0]).toBe(recommended);
    expect(recommended).toHaveProperty('ariaChecked', 'true');
    expect(
      screen.getAllByText(
        'Returning keeps existing Task statuses. The next agent receives your instruction.',
      ),
    ).toHaveLength(1);
    expect(screen.getByText(/The agent of Review carries it out/)).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Drop SAML for them.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide and return' }));

    expect(onSubmit).toHaveBeenCalledWith({
      noteId: awaitingDecisionNote.note.id,
      action: 'decide',
      fields: { instruction: 'Drop SAML for them.', route: { kind: 'return', step: 'solution' } },
    });
  });

  it('says why a return cannot be decided now and keeps In place open', () => {
    const onSubmit = renderDialog(awaitingDecisionNote, {
      kind: 'confirmation',
      step: 'Implement',
    });

    expect(screen.getByText(/Returns are not possible while the result of Implement/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Return to Solution/ })).toHaveProperty(
      'ariaChecked',
      'false',
    );

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep it.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Choose where it is carried out.')).toBeTruthy();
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
