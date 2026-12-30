import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import {
  Button,
  Icon,
  IconButton,
  InlineNote,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Typography,
} from '@nevo/ui';
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isReplacedRepository } from '../../../api';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection } from '../../../shared/workspace-section';
import { uncommittedDecision } from '../commit/decisionCommit';
import {
  checkoutWaitOf,
  gitOperationHolding,
  gitOperationKey,
  isCommitAsked,
  useCheckoutGitState,
} from '../read-model';

type On = Extract<CheckoutGitState, { git: 'on' }>;

/** What the block says under the files, beside their count. */
interface CheckoutNote {
  readonly text: string;
  /** More about it, behind an (i). */
  readonly hint?: string;
  /** `attention` only where the owner has something to do. */
  readonly tone: 'info' | 'attention';
}

/**
 * The one line about what waits, only when something does (owner review 2026-11-30): the reason the
 * Engine names (`checkoutWaitOf`), never derived here. It asks for a commit only where the owner's
 * commit is what ends the wait.
 */
export function checkoutNote(t: TFunction, state: On): CheckoutNote | undefined {
  const operation = gitOperationHolding(state, 'commit');
  if (operation) {
    return { text: t(gitOperationKey(operation)), tone: 'attention' };
  }

  const wait = checkoutWaitOf(state);
  if (wait === 'agent-working') {
    return { text: t('git.repository.commitAfterAgent'), tone: 'info' };
  }

  if (wait === 'agent-outcome-unknown') {
    return {
      text: t('git.repository.commitAfterAgent'),
      hint: t('git.repository.agentUnknownHint'),
      tone: 'info',
    };
  }

  // Nothing here can commit them, whoever they wait for.
  if (state.incompleteCause) {
    return { text: t('git.repository.incomplete'), tone: 'attention' };
  }

  const decision = uncommittedDecision(t, state);
  if (decision) {
    return { ...decision, tone: 'attention' };
  }

  switch (wait) {
    case 'attempt-commit-pending': {
      const pending = state.attempts.find((attempt) => attempt.state === 'commit-pending');

      // Another Specification's attempt is not among them: its number would read as this one's.
      return {
        text: pending
          ? t('git.repository.attemptPending', { attempt: pending.attempt })
          : t('git.repository.otherAttemptPending'),
        tone: 'info',
      };
    }

    case 'document-save-pending':
      return { text: t('git.repository.savePending'), tone: 'info' };
    case 'document-commit-failed':
      return { text: t('git.repository.saveFailed'), tone: 'attention' };
    case 'held-suspension':
      return { text: t('workflowExecution.agent.blocker.heldSuspension.title'), tone: 'info' };
    case 'attempt-open':
      return { text: t('git.repository.attemptOpen'), tone: 'info' };
    case 'other-specification':
      // Only while something waits for them; else they just cannot be committed here.
      return state.waits.runWithAgent || state.waits.close
        ? { text: t('git.repository.otherSpecification'), tone: 'attention' }
        : { text: t('git.repository.otherSpecificationFiles'), tone: 'info' };
    case 'attempt-commit-failed':
      return { text: t('git.repository.waitsConfirm'), tone: 'attention' };
    case 'uncommitted-files':
      return {
        text: t(
          state.waits.runWithAgent
            ? 'git.repository.waitsRunAndClose'
            : 'git.repository.waitsClose',
        ),
        tone: 'attention',
      };

    default:
      return undefined;
  }
}

/**
 * Whose the uncommitted files are, by kind, only the kinds there are: the agent's work (the same
 * files the take-over dialog names), SpecFlow's own saves, changes outside SpecFlow. One part each.
 */
export function kindsOf(t: TFunction, state: On): readonly string[] {
  const count = (kind: On['files'][number]['kind']) =>
    state.files.filter((file) => file.kind === kind).length;

  return (
    [
      ['attempt', 'git.repository.byAgent'],
      ['saved', 'git.repository.bySpecFlow'],
      ['outside', 'git.repository.outside'],
    ] as const
  )
    .map(([kind, key]) => [key, count(kind)] as const)
    .filter(([, n]) => n > 0)
    .map(([key, n]) => t(key, { count: n }));
}

/** The (i) after a note. */
function NoteHint({ text, label }: { readonly text: string; readonly label: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton
          icon="info"
          size="xs"
          variant="ghost"
          aria-label={label}
          className="-my-1 ml-0.5 align-middle"
        />
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={16} aria-label={label} className="w-72 p-3">
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {text}
        </Typography>
      </PopoverContent>
    </Popover>
  );
}

/** The (i) stays beside the last word: it never wraps to a line of its own. */
function TextWithHint({ text, children }: { readonly text: string; readonly children: ReactNode }) {
  const last = text.lastIndexOf(' ') + 1;

  return (
    <>
      {text.slice(0, last)}
      <span className="whitespace-nowrap">
        {text.slice(last)}
        {children}
      </span>
    </>
  );
}

/** A label and its value (Name, Base): the value right after its label's column, never far away. */
function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <>
      <dt className="text-content-secondary">{label}</dt>
      <dd className="m-0 min-w-0 text-content-primary [overflow-wrap:anywhere]">{value}</dd>
    </>
  );
}

/**
 * The Repository block of the Overview and the Task page (ADR 0029, owner review 2026-11-30): a
 * compact summary of the Specification's checkout, whatever the number of files. It informs; the
 * Commit panel acts. Status, Name, Base and the pull request when one is known; when files are
 * uncommitted their count, whose they are by kind (`kindsOf`; not while an agent works, whose files
 * are told apart when its Turn ends), one line of what waits (`checkoutNote`, only when something
 * does) and Commit: disabled while a commit of the owner waits, filled only while one is asked for.
 * While a Git operation holds commits there is no Commit: the Repository screen says how it ends.
 * Nothing when Git is off or the Runtime has no checkout.
 */
export function RepositoryBlock({
  specId,
  onCommit,
  pullRequest,
  unpushed = 0,
  headingTag = 'h3',
  commitEmphasis = 'primary',
  onOpenRepository,
}: {
  readonly specId: string;
  readonly onCommit: () => void;
  /** One more fact, after Name and Base (`PullRequestFact`). */
  readonly pullRequest?: ReactNode;
  /** Commits that wait for a push: with every file committed they are what is left to do. */
  readonly unpushed?: number;
  /** Opens the Specification's Repository screen (the Overview's link to it, like All tasks). */
  readonly onOpenRepository?: () => void;
  readonly headingTag?: 'h2' | 'h3';
  /**
   * Commit's weight (F7): `secondary` while NOW already leads with Commit changes… for the same
   * checkout (the checkout blocker), so the page has one filled Commit.
   */
  readonly commitEmphasis?: 'primary' | 'secondary';
}) {
  const { t } = useTranslation();
  const { hidden, state, isAwaited, error, refetch } = useCheckoutGitState(specId);
  if (hidden) {
    return null;
  }

  const count = state?.files.length ?? 0;
  const operation = gitOperationHolding(state, 'commit');
  const note = state && checkoutNote(t, state);
  const commitWaits = state?.waits.commit !== undefined;
  const agentHolds =
    state?.waits.commit === 'agent-working' || state?.waits.commit === 'agent-outcome-unknown';

  return (
    <WorkspaceSection aria-labelledby={`repository-${specId}`} data-git-repository="">
      <WorkspaceSection.Header
        id={`repository-${specId}`}
        title={t('git.repository.heading')}
        icon={productIcons.repository}
        headingTag={headingTag}
        {...(onOpenRepository
          ? { viewAll: { label: t('git.repository.openRepository'), onPress: onOpenRepository } }
          : {})}
        actions={
          state && count === 0 && !state.incompleteCause ? (
            <span className="flex items-center gap-1.5 text-body-sm text-content-secondary">
              <Icon
                name={operation ? 'triangle-alert' : unpushed > 0 ? 'info' : 'circle-check'}
                size="sm"
                className={
                  operation
                    ? 'text-status-attention'
                    : unpushed > 0
                      ? 'text-content-muted'
                      : 'text-status-success'
                }
              />
              {/* Conflicts all resolved to the branch's own version change no file. */}
              {operation
                ? t(gitOperationKey(operation))
                : unpushed > 0
                  ? t('git.next.unpushed', { count: unpushed })
                  : t('git.repository.upToDate')}
            </span>
          ) : undefined
        }
      />
      {state ? (
        <>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm">
            <Fact label={t('git.repository.branch')} value={state.branch} />
            {state.base ? <Fact label={t('git.repository.base')} value={state.base} /> : null}
            {pullRequest}
          </dl>
          {count > 0 || state.incompleteCause ? (
            <div className="flex min-w-0 items-start gap-3 border-t border-divider pt-3">
              <productIcons.uncommittedFiles
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-content-muted"
              />
              <div className="grid min-w-0 flex-1 gap-0.5">
                <Typography as="p" variant="body-sm" className="font-medium text-content-primary">
                  {t('git.repository.uncommitted', { count })}
                </Typography>
                {count > 0 && !agentHolds ? (
                  <Typography
                    as="p"
                    variant="body-sm"
                    className="text-content-secondary"
                    data-repository-kinds=""
                  >
                    {kindsOf(t, state).map((part, index, parts) => (
                      // A part never breaks; the line wraps between parts, the separator ending
                      // the part before it (a wrapped line never starts with it).
                      <span key={part}>
                        {index > 0 ? ' ' : null}
                        <span className="whitespace-nowrap">
                          {index < parts.length - 1 ? `${part} ·` : part}
                        </span>
                      </span>
                    ))}
                  </Typography>
                ) : null}
                {note?.hint && note.tone === 'info' ? (
                  <Typography
                    as="p"
                    variant="body-sm"
                    className="flex items-center text-content-secondary"
                    data-repository-note="info"
                  >
                    <span>{note.text}</span>
                    <NoteHint text={note.hint} label={t('git.repository.aboutCommitHeld')} />
                  </Typography>
                ) : note ? (
                  <InlineNote tone={note.tone} data-repository-note={note.tone}>
                    {note.hint ? (
                      <TextWithHint text={note.text}>
                        <NoteHint text={note.hint} label={t('workflowExecution.answer.why')} />
                      </TextWithHint>
                    ) : (
                      note.text
                    )}
                  </InlineNote>
                ) : null}
              </div>
              {!state.incompleteCause && !operation && count > 0 ? (
                <Button
                  size="sm"
                  // Primary only while a commit is asked for: never while it waits.
                  variant={isCommitAsked(state) && !isAwaited ? commitEmphasis : 'secondary'}
                  leadingIcon={productIcons.commit}
                  onClick={onCommit}
                  disabled={commitWaits || isAwaited}
                >
                  {t('git.repository.commit')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {isReplacedRepository(error)
            ? t('unreadable.replaced.description')
            : t('git.repository.failed')}{' '}
          <TextAction onClick={() => void refetch()}>{t('common.retry')}</TextAction>
        </Typography>
      )}
    </WorkspaceSection>
  );
}
