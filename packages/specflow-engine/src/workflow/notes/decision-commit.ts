import type { SpecFlowEngine } from '../../application';
import { inspectWorkspaceExecution } from '../../execution';
import type { StoredMessage } from '../../specs/manual-commit';
import { COMMIT_SUBJECT_MAX } from '../../version-control/commits/commit-message';
import {
  commitTurnsWork,
  type TurnsCommitOptions,
  type TurnsCommitResult,
} from '../agent/finalize/attempt-commit/turns-commit';
import { codePoints, oneLine } from '../agent/finalize/attempt-commit/message';

export interface DecisionTurnCommit {
  /** The commit's own operation: the same one again never makes a second commit. */
  readonly operationId: string;
  readonly specId: string;
  readonly note: { readonly id: string; readonly title: string };
  readonly decisionId: string;
  /** The Runtime invocation of the Turn. */
  readonly invocationId: string;
}

/**
 * The commit of what a Turn that carried out an owner's decision changed through SpecFlow (ADR 0042),
 * as an attempt's commit is made (ADR 0026, D15) and with its rules: whatever the documents commit
 * policy says, only the entries that Turn alone wrote. Files the agent changed any other way are never
 * in it. After the Turn's claim settled; throws why it was not made.
 */
export async function commitDecisionTurn(
  engine: SpecFlowEngine,
  input: DecisionTurnCommit,
  options: TurnsCommitOptions = {},
): Promise<TurnsCommitResult> {
  const { operationId, specId, invocationId } = input;
  const execution = await inspectWorkspaceExecution(engine, invocationId);
  if (execution?.phase !== 'settled') {
    throw new Error('The Turn of the decision has not ended.');
  }

  return commitTurnsWork(
    engine,
    {
      operationId,
      specId,
      workspaceId: execution.workspace.workspaceId,
      invocations: new Set([invocationId]),
      message: (slug) => decisionCommitMessage(input, slug),
    },
    options,
  );
}

/** `spec(specification): decision "<note title>" by agent in <slug>`, or the first shorter form that fits. */
export function decisionCommitMessage(
  { note, decisionId }: Pick<DecisionTurnCommit, 'note' | 'decisionId'>,
  slug: string,
): StoredMessage {
  const title = oneLine(note.title);
  const scope = 'spec(specification): ';
  const candidates = [
    `${scope}decision "${title}" by agent in ${slug}`,
    `${scope}decision "${title}" by agent`,
    `${scope}carry out a decision by agent in ${slug}`,
  ];

  return {
    subject:
      candidates.find((subject) => codePoints(subject) <= COMMIT_SUBJECT_MAX) ??
      `${scope}carry out a decision by agent`,
    body: [`The owner's decision on the note "${title}".`, `Specification: ${slug}`].join('\n'),
    trailers: {
      'Nevo-Action': 'decision-commit',
      'Nevo-Note': note.id,
      'Nevo-Decision': decisionId,
    },
  };
}
