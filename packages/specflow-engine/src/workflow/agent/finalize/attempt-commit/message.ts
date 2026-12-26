/**
 * The words of an agent attempt's commit (D15): `spec(<subject>): <step title> (attempt n) by agent
 * in <slug>`, whole (an Engine subject is never cut: a shorter form is taken whole), and the
 * attempt's trailers. A suspended attempt's commit (#328) says `work in progress, suspended` and
 * carries `Nevo-Outcome: suspended` (with `Nevo-Work: commit` when it holds the agent's work, and
 * `Nevo-Delegated: definition` when the workflow definition, not the owner, decided to commit it), so
 * it never reads as a finished step; an interrupted attempt's commit (ADR 0036) says `work in
 * progress, interrupted` with `Nevo-Outcome: interrupted`, the same way. When the owner set the
 * agent's work aside or discarded it (ADR 0037) the commit holds only SpecFlow's records and
 * documents and says `<outcome>, work set aside` or `<outcome>, work discarded`, with `Nevo-Work:
 * set-aside|discard` and `Nevo-Snapshot` naming the commit that secured the files. An attempt
 * whose start restored set-aside or discarded work carries
 * `Nevo-Inherited: <attempt id>`, the attempt whose work it was, so its commit never reads as
 * the agent's own work alone. `Nevo-Action: attempt-commit` stays for every reader. Pure.
 */
import { COMMIT_SUBJECT_MAX } from '../../../../version-control/commits/commit-message';
import type { StoredMessage } from '../../../../specs/manual-commit';
import type { AgentAttemptJournal } from '../../journal/model';

/** A commit of work in progress: how the attempt ended, and how its commit came to be. */
export interface WorkInProgressCommit {
  readonly outcome: 'suspended' | 'interrupted';
  readonly work?: 'commit' | 'set-aside' | 'discard';
  readonly by?: 'owner' | 'definition';
  /** `work: set-aside|discard`: the commit that secured the files (absent: none differed). */
  readonly snapshot?: string;
}

export const codePoints = (text: string): number => Array.from(text).length;

/** The subject's scope: the Task of a Task attempt, else `specification`. */
function scopeOf(journal: AgentAttemptJournal): string {
  return journal.subject.kind === 'task' ? journal.subject.taskId : 'specification';
}

/** One line: control characters and line breaks become spaces. */
export const oneLine = (text: string): string =>
  text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();

export function attemptCommitMessage(
  journal: AgentAttemptJournal,
  stepTitle: string,
  slug: string,
  wip?: WorkInProgressCommit,
): StoredMessage {
  const scope = `spec(${scopeOf(journal)}): `;
  const title = oneLine(stepTitle) || journal.step;
  const n = String(journal.attempt);
  const label =
    wip === undefined
      ? ''
      : wip.work === 'discard'
        ? ` ${wip.outcome}, work discarded`
        : wip.work === 'set-aside'
          ? ` ${wip.outcome}, work set aside`
          : ` work in progress, ${wip.outcome}`;
  const candidates = [
    {
      subject: `${scope}${title}${label} (attempt ${n}) by agent in ${slug}`,
      title: true,
      slug: true,
    },
    { subject: `${scope}${title}${label} (attempt ${n}) by agent`, title: true, slug: false },
    { subject: `${scope}attempt ${n}${label} by agent in ${slug}`, title: false, slug: true },
    { subject: `${scope}attempt ${n}${label} by agent`, title: false, slug: false },
  ];
  const chosen =
    candidates.find((candidate) => codePoints(candidate.subject) <= COMMIT_SUBJECT_MAX) ??
    candidates.at(-1)!;
  const actor = journal.proposal?.actor ?? journal.actor;
  // People read the tool and the model by their titles, "Claude Code · Opus 5.5", as the UI names
  // the agent; the model's id stays in the trailer.
  const model = actor.details.modelTitle ?? actor.details.model;
  const agent = [
    oneLine(actor.details.providerTitle ?? actor.details.provider),
    model && oneLine(model),
  ]
    .filter(Boolean)
    .join(' · ');
  const body = [
    ...(chosen.title ? [] : [`Step: ${title}`]),
    `Step ${journal.step}, attempt ${String(journal.attempt)}, by agent ${agent}.`,
    ...(chosen.slug ? [] : [`Specification: ${slug}`]),
  ].join('\n');

  return {
    subject: chosen.subject,
    body,
    trailers: {
      'Nevo-Action': 'attempt-commit',
      'Nevo-Attempt': journal.operationId,
      'Nevo-Step': `${journal.step}#${String(journal.attempt)}`,
      ...(actor.details.model !== undefined ? { 'Nevo-Model': actor.details.model } : {}),
      ...(journal.subject.kind === 'task' ? { 'Nevo-Task': journal.subject.taskId } : {}),
      ...(wip !== undefined ? { 'Nevo-Outcome': wip.outcome } : {}),
      ...(wip?.work !== undefined ? { 'Nevo-Work': wip.work } : {}),
      ...(wip?.snapshot !== undefined ? { 'Nevo-Snapshot': wip.snapshot } : {}),
      ...(wip?.by === 'definition' ? { 'Nevo-Delegated': 'definition' } : {}),
      ...(journal.inherited !== undefined
        ? { 'Nevo-Inherited': journal.inherited.fromAttemptId }
        : {}),
    },
  };
}
