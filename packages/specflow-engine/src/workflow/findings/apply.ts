import {
  FINDING_CHANGES,
  FINDING_PLACE_MAX_LENGTH,
  FINDING_TEXT_MAX_LENGTH,
  type FindingChangeKind,
  type FindingEntry,
} from '@nevo/specflow-contracts/documents';

import { transitionVerdict } from '../definitions/finish-result';
import type { WorkStep, WorkflowTransition } from '../definitions/model';
import { WorkflowError } from '../errors';
import type { FindingDecision } from '../state/finding-decision';
import type { WorkflowRun } from '../state/model';
import { foldFindings, nextFindingNumber, openFindings, type Finding } from './fold';
import type { AttemptFindings, FindingChange, UnrecordedFinding } from './model';

/** The attempt that finishes, and the findings the run has before it. */
export interface FindingFinish {
  readonly run: WorkflowRun;
  readonly decisions: readonly FindingDecision[];
  readonly step: WorkStep;
  /** `human`: the owner's own finish, which may also decide what only the owner decides. */
  readonly actorClass: 'human' | 'agent';
  readonly entries: readonly FindingEntry[] | undefined;
  /** The transition the finish takes. */
  readonly transition: WorkflowTransition;
}

/**
 * The findings a finish records with its result, judged against the run; `undefined` when it says
 * nothing about findings. One entry that does not hold refuses the whole finish and is named.
 *
 * Refuses `WORKFLOW_FINDINGS_OPEN` when the result passes the judged work (`transitionVerdict`) while
 * a blocking finding this step raised stays open. Minor findings and findings of other steps never
 * refuse a finish.
 */
export function planFindings(finish: FindingFinish): AttemptFindings | undefined {
  const findings = foldFindings(finish.run, finish.decisions);
  const changes = compileEntries(finish, findings);
  if (transitionVerdict(finish.step, finish.transition) === 'passes') {
    assertNoneBlocking(finish.step, findings, changes);
  }

  return changes.length > 0 ? { kind: 'findings', findings: changes } : undefined;
}

/**
 * What the entries of a held finish (validated when it was proposed) would change now: new findings
 * with the id they would get, and the changes of findings that are still open. Judges nothing; the
 * finish itself does.
 */
export function proposedFindingChanges(
  run: WorkflowRun,
  decisions: readonly FindingDecision[],
  entries: readonly FindingEntry[],
): readonly FindingChange[] {
  const open = new Set(openFindings(foldFindings(run, decisions)).map(({ id }) => id));
  let next = nextFindingNumber(run, decisions);

  return entries.flatMap((entry, index): FindingChange[] => {
    const named = entryName(entry, index);
    if (entry.id === undefined) {
      return [{ id: `F${String(next++)}`, ...newFinding(entry, named) }];
    }

    return open.has(entry.id) ? [{ id: entry.id, ...changeOf(entry, named) }] : [];
  });
}

/** The entries of a finish that was refused (validated when it was proposed), without ids for new ones. */
export function unrecordedFindings(entries: readonly FindingEntry[]): UnrecordedFinding[] {
  return entries.map((entry, index): UnrecordedFinding => {
    const named = entryName(entry, index);

    return entry.id === undefined
      ? newFinding(entry, named)
      : { id: entry.id, ...changeOf(entry, named) };
  });
}

const entryName = (entry: FindingEntry, index: number): string =>
  `Finding entry ${String(index + 1)}${entry.id !== undefined ? ` (${entry.id})` : ''}`;

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

function compileEntries(
  finish: FindingFinish,
  findings: readonly Finding[],
): readonly FindingChange[] {
  const entries = finish.entries ?? [];
  const known = new Map(findings.map((finding) => [finding.id, finding]));
  const seen = new Set<string>();
  let next = nextFindingNumber(finish.run, finish.decisions);

  return entries.map((entry, index): FindingChange => {
    const named = entryName(entry, index);
    if (entry.id === undefined) {
      return { id: `F${String(next++)}`, ...newFinding(entry, named) };
    }

    if (seen.has(entry.id)) {
      invalid(`${named} changes the finding a second time: keep one entry for each finding.`);
    }

    seen.add(entry.id);
    const finding = known.get(entry.id);
    if (!finding) {
      const open = openFindings(findings).map((candidate) => candidate.id);
      invalid(
        `${named} names no finding of this run. ${open.length > 0 ? `Open: ${bounded(open)}.` : 'It has no open finding.'} For a new finding leave the id out: SpecFlow assigns it.`,
      );
    }

    const { change, text } = changeOf(entry, named);
    assertRole(finish, finding, change, named);
    assertStillOpen(finish.run, finding, named);

    return { id: entry.id, change, text };
  });
}

function textOf(value: string, max: number, what: string): string {
  const text = value.trim();
  if (text === '' || text.length > max) {
    invalid(`${what} must be a text of 1 to ${String(max)} characters.`);
  }

  return text;
}

function newFinding(
  entry: FindingEntry,
  named: string,
): Omit<FindingChange & { change: 'raised' }, 'id'> {
  const change = FINDING_CHANGES.find((kind) => entry[kind] !== undefined);
  if (change !== undefined) {
    invalid(`${named} is "${change}" without the id of the finding it changes.`);
  }

  if (entry.place === undefined || entry.severity === undefined || entry.text === undefined) {
    invalid(
      `${named} is a new finding without its place, severity or text: a new finding needs all three, a change of an existing one its id.`,
    );
  }

  const place = textOf(entry.place, FINDING_PLACE_MAX_LENGTH, `${named}: the place`);
  if (/[\r\n]/u.test(place)) {
    invalid(`${named}: the place is one line, for example architecture.md#section or src/a.ts:12.`);
  }

  return {
    change: 'raised',
    place,
    severity: entry.severity,
    text: textOf(entry.text, FINDING_TEXT_MAX_LENGTH, `${named}: the text`),
  };
}

function changeOf(
  entry: FindingEntry,
  named: string,
): { readonly change: FindingChangeKind; readonly text: string } {
  const kinds = FINDING_CHANGES.filter((kind) => entry[kind] !== undefined);
  const [change] = kinds;
  if (
    change === undefined ||
    kinds.length > 1 ||
    entry.place !== undefined ||
    entry.severity !== undefined ||
    entry.text !== undefined
  ) {
    invalid(
      `${named} needs exactly one of ${FINDING_CHANGES.join(', ')} with its reason, and no other field.`,
    );
  }

  return {
    change,
    text: textOf(entry[change] ?? '', FINDING_TEXT_MAX_LENGTH, `${named}: the reason`),
  };
}

function assertRole(
  finish: FindingFinish,
  finding: Finding,
  change: FindingChangeKind,
  named: string,
): void {
  const raising = finding.step === finish.step.id;
  const owner = finish.actorClass === 'human';
  switch (change) {
    case 'risk-accepted':
      if (!owner) {
        throw new WorkflowError(
          'WORKFLOW_OWNER_DECISION_REQUIRED',
          `${named}: only the owner accepts the risk of a finding. Fix it or answer it, or ask the owner.`,
        );
      }

      return;
    case 'addressed':
    case 'disputed':
      if (raising) {
        invalid(
          `${named}: the step "${finding.step}" raised the finding, so it does not answer it. Use verified, rejected or still-open.`,
        );
      }

      return;
    case 'rejected':
      if (!raising && !owner) {
        invalid(notYours(finding, named));
      }

      return;
    default:
      if (!raising) {
        invalid(notYours(finding, named));
      }
  }
}

const notYours = (finding: Finding, named: string) =>
  `${named}: only the step "${finding.step}", which raised the finding, or the owner closes it. Use addressed or disputed with a reason.`;

/**
 * A finding the owner closed while this attempt worked is accepted without an effect (the owner's
 * decision stands): the attempt could not know. One closed before the attempt is refused.
 */
function assertStillOpen(run: WorkflowRun, finding: Finding, named: string): void {
  if (finding.state === 'open') {
    return;
  }

  const active = run.attempts.at(-1);
  const by = finding.closed?.by;
  if (by?.kind === 'owner' && by.during === true && by.after + 1 === active?.sequence) {
    return;
  }

  invalid(
    `${named}: the finding is ${finding.state} already. Leave the entry out; raise a new finding for a new problem.`,
  );
}

/** At most this many findings are named in a refusal; the list command shows all. */
const NAMED_IN_MESSAGE = 10;

function bounded(names: readonly string[]): string {
  const more = names.length - NAMED_IN_MESSAGE;

  return `${names.slice(0, NAMED_IN_MESSAGE).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
}

function assertNoneBlocking(
  step: WorkStep,
  findings: readonly Finding[],
  changes: readonly FindingChange[],
): void {
  const closed = new Set(
    changes
      .filter(({ change }) => ['verified', 'rejected', 'risk-accepted'].includes(change))
      .map(({ id }) => id),
  );
  const open = [
    ...blockingOf(findings, step.id)
      .filter((finding) => !closed.has(finding.id))
      .map((finding) => `${finding.id} (${finding.place})`),
    // Its id is assigned only once the finish is accepted.
    ...changes.flatMap((change) =>
      change.change === 'raised' && change.severity === 'blocking'
        ? [`a new one (${change.place})`]
        : [],
    ),
  ];
  if (open.length === 0) {
    return;
  }

  throw new WorkflowError(
    'WORKFLOW_FINDINGS_OPEN',
    `The step "${step.id}" cannot pass while blocking findings it raised are open: ${bounded(open)}. Mark each one verified, or rejected with a reason, in the findings of this finish; or finish with the result that sends the work back; or the owner accepts the risk.`,
  );
}

/** The open blocking findings a passing result of `step` waits for. */
export function blockingOf(findings: readonly Finding[], step: string): Finding[] {
  return findings.filter(
    (finding) =>
      finding.state === 'open' && finding.severity === 'blocking' && finding.step === step,
  );
}
