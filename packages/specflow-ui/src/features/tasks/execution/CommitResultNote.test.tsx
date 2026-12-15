// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { CommitResultNote } from './CommitResultNote';
import type { CommitResult } from './commitResult';

afterEach(cleanup);

const renderNote = (result: CommitResult, locale: 'en' | 'pl' = 'en') =>
  render(
    <LocalizationProvider instance={createSpecFlowI18n(locale)}>
      <CommitResultNote result={result} />
    </LocalizationProvider>,
  );

const RUN = 'specs/active/s/.execution/tasks/a.yaml';
const DOCUMENT = 'specs/active/s/design.md';

describe('CommitResultNote', () => {
  it('says nothing when the commit took everything', () => {
    const { container } = renderNote({
      action: 'return',
      postActions: [
        {
          action: 'commit-execution-state',
          status: 'completed',
          commit: { sha: 'a', paths: [RUN] },
        },
      ],
    });

    expect(container.textContent).toBe('');
  });

  it('tells a Return apart from its commit that held earlier inseparable changes', () => {
    renderNote({
      action: 'return',
      postActions: [
        {
          action: 'commit-execution-state',
          status: 'completed',
          held: { edited: [], paths: [DOCUMENT, RUN], inseparable: [DOCUMENT] },
        },
      ],
    });

    expect(
      screen.getByText(
        `The run is back at the earlier step. The workflow files of this change also hold earlier ` +
          `changes that cannot be separated from it, so SpecFlow made no commit (files: ` +
          `${DOCUMENT}). Commit them together in Repository → Commit.`,
      ),
    ).toBeTruthy();
  });

  it('tells a Confirm apart from its commit that failed', () => {
    renderNote({
      action: 'confirm',
      postActions: [
        {
          action: 'commit-execution-state',
          status: 'failed',
          code: 'MANUAL_COMMIT_CONFLICT',
          message: 'A path was edited.',
        },
      ],
    });

    expect(
      screen.getByText(
        'The result is confirmed. Its workflow state was not committed (MANUAL_COMMIT_CONFLICT): ' +
          'it stays uncommitted. Commit it in Repository → Commit; otherwise Close includes it.',
      ),
    ).toBeTruthy();
  });

  it('tells a Reject apart from its commit that held a shared file, in Polish too', () => {
    const result: CommitResult = {
      action: 'reject',
      postActions: [
        {
          action: 'commit-execution-state',
          status: 'completed',
          commit: { sha: 'a', paths: [RUN] },
          held: { edited: [], paths: ['x/tasks/index.yaml'], shared: ['x/tasks/index.yaml'] },
        },
      ],
    };
    renderNote(result);
    expect(
      screen.getByText(
        /^The result is rejected\. The shared workflow files stay uncommitted .*\(x\/tasks\/index\.yaml\)/,
      ),
    ).toBeTruthy();
    cleanup();

    renderNote(result, 'pl');
    expect(screen.getByText(/^Wynik jest odrzucony\. Wspólne pliki przepływu/)).toBeTruthy();
  });

  it('says a Retry commit made no commit, and a replayed change made none either', () => {
    renderNote({
      action: 'retry',
      postActions: [{ action: 'attempt-commit', status: 'completed' }],
    });
    expect(
      screen.getByText(
        'The commit was tried again. Nothing was left to commit, so no new commit was made.',
      ),
    ).toBeTruthy();
    cleanup();

    renderNote({
      action: 'retry',
      postActions: [
        { action: 'commit-execution-state', status: 'skipped', reason: 'no-operation' },
      ],
    });
    expect(
      screen.getByText(
        'The commit was tried again. SpecFlow made no commit now, because this change was already ' +
          'recorded earlier. If its files are still uncommitted, commit them in Repository → Commit.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/nothing left to commit/)).toBeNull();
  });

  it('says nothing for a Retry commit that committed the attempt', () => {
    const { container } = renderNote({
      action: 'retry',
      postActions: [
        { action: 'attempt-commit', status: 'completed', commit: { sha: 'b', paths: [RUN] } },
      ],
    });

    expect(container.textContent).toBe('');
  });

  it("tells an owner write's document operation commit that failed, and not one still pending", () => {
    const renderWrite = (state: 'failed' | 'pending') =>
      render(
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <CommitResultNote
            postActions={[]}
            done="The note is resolved."
            operationCommit={{
              operationId: 'op-1',
              commit: { state, reason: state === 'failed' ? 'index-locked' : 'settling' },
            }}
          />
        </LocalizationProvider>,
      );

    expect(renderWrite('pending').container.textContent).toBe('');
    cleanup();
    renderWrite('failed');
    expect(
      screen.getByText(
        'The note is resolved. Its commit failed (index-locked): the change is saved, but not ' +
          'committed, and the specification cannot be closed until it is. Retry the commit with ' +
          '“nevo-specflow specs documents retry op-1”.',
      ),
    ).toBeTruthy();
  });

  it('points a failed commit that needs recovery to its status and the recovery, never to retry', () => {
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <CommitResultNote
          postActions={[]}
          done="The note is resolved."
          operationCommit={{
            operationId: 'op-1',
            commit: { state: 'failed', reason: 'history-changed', recoveryRequired: true },
          }}
        />
      </LocalizationProvider>,
    );

    expect(
      screen.getByText(
        'The note is resolved. Its commit failed (history-changed) and needs recovery: the change ' +
          'is saved, but not committed, and the specification cannot be closed until it is. A ' +
          'retry is not possible. Check the operation with “nevo-specflow specs documents status ' +
          'op-1”, then recover it with “nevo-specflow specs documents recover op-1” and ' +
          '--resume, --adopt or --abandon.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/documents retry/u)).toBeNull();
  });
});
