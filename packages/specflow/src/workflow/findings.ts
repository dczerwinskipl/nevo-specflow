import {
  decideFinding,
  listFindings,
  type DecideFindingResult,
  type Finding,
  type FindingDecisionState,
  type FindingList,
  type WorkflowSubject,
} from '@nevo/specflow-engine';
import type { Command } from 'commander';

import type { ExecutionSession } from '../execution-session';
import type { localOwner } from '../local-actor';
import { postActionLines, subjectLabel } from './present';

interface FindingOptions {
  readonly task?: string;
  readonly projectRoot?: string;
  readonly json?: boolean;
}

/** What the `workflow` command shares with this group. */
export interface FindingsCommandTools {
  readonly common: (command: Command) => Command;
  readonly run: (
    options: FindingOptions,
    kind: 'read' | 'change',
    body: (session: ExecutionSession) => Promise<void>,
  ) => Promise<void>;
  readonly emit: (options: FindingOptions, json: unknown, lines: readonly string[]) => void;
  readonly subjectOf: (specId: string, options: FindingOptions) => WorkflowSubject;
  readonly owner: () => ReturnType<typeof localOwner>;
}

/**
 * `workflow findings ...` (ADR 0040): list the findings of a run, and the owner's decisions about one
 * outside a finish. An agent may only list them.
 */
export function addFindingsCommands(workflow: Command, tools: FindingsCommandTools): void {
  const { common, run, emit, subjectOf, owner } = tools;
  const findings = workflow
    .command('findings')
    .description('The findings of a Specification or Task run: list, accept the risk, reject');

  common(
    findings
      .command('list')
      .description(
        'List every finding of the run, open ones first, with its answers and how it was closed (read-only)',
      ),
  ).action(async (specId: string, options: FindingOptions) => {
    await run(options, 'read', async ({ workflow: dependencies }) => {
      const result = await listFindings(dependencies, subjectOf(specId, options));
      emit(options, result, findingListLines(result));
    });
  });

  const decision = (name: string, state: FindingDecisionState, description: string): void => {
    common(
      findings
        .command(name)
        .description(description)
        .requiredOption('--reason <text>', 'Why; recorded with the finding'),
    )
      .argument('<finding-id>', 'The finding, for example F2 (see "workflow findings list")')
      .action(
        async (specId: string, finding: string, options: FindingOptions & { reason: string }) => {
          await run(options, 'change', async ({ workflow: dependencies }) => {
            const result = await decideFinding(dependencies, {
              subject: subjectOf(specId, options),
              finding,
              state,
              reason: options.reason,
              actor: owner(),
            });
            emit(options, result, findingDecisionLines(result));
          });
        },
      );
  };

  decision(
    'accept-risk',
    'risk-accepted',
    "Accept the risk of an open finding as the owner: it is closed for good and no longer holds the step's result",
  );
  decision(
    'reject',
    'rejected',
    'Reject an open finding as the owner: it is not a problem. It is closed for good',
  );
}

const by = (entry: { readonly step: string; readonly attempt: number }): string =>
  `${entry.step}#${String(entry.attempt)}`;

/** One finding whole, its further text lines indented so none reads as an entry of the list. */
function findingLines(finding: Finding): string[] {
  const text = (label: string, value: string): string =>
    `  ${label}: ${value.replace(/\r\n|\r|\n/g, '\n    ')}`;
  const { closed } = finding;

  return [
    `${finding.id} [${finding.state}, ${finding.severity}] ${finding.place} (raised by ${by(finding)})`,
    text('Text', finding.text),
    // In the order of the run: an answer and the next remark follow each other.
    ...[
      ...finding.answers.map((answer) => ({ ...answer, label: answer.kind })),
      ...finding.remarks.map((remark) => ({ ...remark, label: 'still open' })),
    ]
      .sort((left, right) => left.sequence - right.sequence)
      .map((entry) => text(`${entry.label} (${by(entry)})`, entry.text)),
    ...(closed
      ? [
          text(
            `${finding.state} (${closed.by.kind === 'owner' ? 'the owner' : by(closed.by)}, ${closed.at})`,
            closed.reason,
          ),
        ]
      : finding.answers.length === 0
        ? ['  No answer yet.']
        : []),
  ];
}

/** `workflow findings list`: every finding whole, the open ones first. */
export function findingListLines(list: FindingList): string[] {
  const open = list.findings.filter((finding) => finding.state === 'open');
  const closed = list.findings.filter((finding) => finding.state !== 'open');

  return [
    list.findings.length === 0
      ? `Findings: ${subjectLabel(list.subject)} has none in effect.`
      : `Findings: ${subjectLabel(list.subject)}, ${String(open.length)} open, ${String(closed.length)} closed`,
    ...[...open, ...closed].flatMap(findingLines),
    ...(list.pending.length > 0
      ? [
          'Part of a result that waits for confirmation, not in effect yet:',
          ...list.pending.map((change) =>
            change.change === 'raised'
              ? `  ${change.id} new, ${change.severity}, ${change.place}: ${change.text.replace(/\s+/g, ' ')}`
              : `  ${change.id} ${change.change}: ${change.text.replace(/\s+/g, ' ')}`,
          ),
        ]
      : []),
  ];
}

function findingDecisionLines(result: DecideFindingResult): string[] {
  const { finding } = result;

  return [
    `${result.replayed ? 'Already recorded' : 'Recorded'}: finding ${finding.id} of ${subjectLabel(result.subject)} is ${finding.state}`,
    ...postActionLines(result.postActions ?? []),
  ];
}
