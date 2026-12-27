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
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { WorkspaceSection } from '../../../shared/workspace-section';
import { isCommitRunning, useCheckoutGitState } from '../read-model';

type On = Extract<CheckoutGitState, { git: 'on' }>;

/** The pull request of the branch, when the Runtime knows one. */
export interface RepositoryPullRequest {
  readonly number: number;
  readonly onViewChanges: () => void;
}

/**
 * The one line that says what is blocked, only when something is (owner review 2026-11-30): what
 * waits is derived from the kinds of files (SpecFlow's saves never hold Run with agent).
 */
export function blockerLine(t: TFunction, state: On): string | undefined {
  // SpecFlow commits an attempt's work itself: no commit is asked of the owner meanwhile.
  if ((state.files.length === 0 && !state.waits.confirm) || isCommitRunning(state)) {
    return undefined;
  }

  if (state.merging) {
    return t('git.panel.mergeInProgress');
  }

  if (state.waits.confirm) {
    return t('git.repository.waitsConfirm');
  }

  if (state.waits.runWithAgent) {
    return t('git.repository.waitsRunAndClose');
  }

  return state.waits.close ? t('git.repository.waitsClose') : undefined;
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

/** A label and its value (Branch, Base): the value right after its label's column, never far away. */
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
 * Commit panel acts. Status, Branch and Base; when files are uncommitted their count, whose they
 * are by kind (`kindsOf`), one line of what is blocked (only when something is) and Commit; the
 * pull request when one is known. During an unfinished merge there is no Commit: the Repository
 * screen says how the merge ends. Nothing when Git is off or the Runtime has no
 * checkout.
 */
export function RepositoryBlock({
  specId,
  onCommit,
  pullRequest,
  headingTag = 'h3',
  commitEmphasis = 'primary',
  commitHeld: heldReason,
  commitHeldHint,
  onOpenRepository,
}: {
  readonly specId: string;
  readonly onCommit: () => void;
  readonly pullRequest?: RepositoryPullRequest;
  /** Opens the Specification's Repository screen (the Overview's link to it, like All tasks). */
  readonly onOpenRepository?: () => void;
  readonly headingTag?: 'h2' | 'h3';
  /**
   * Commit's weight (F7): `secondary` while NOW already leads with Commit changes… for the same
   * checkout (the checkout blocker), so the page has one filled Commit.
   */
  readonly commitEmphasis?: 'primary' | 'secondary';
  /**
   * Why Commit waits: the commit of an interrupted attempt's work in progress is pending or failed,
   * and a commit here would take its files from it (O5, ADR 0036), or an agent may still work in the
   * checkout. Commit stays in view, disabled, with this reason above it (explain before action), and
   * nothing else asks for a commit.
   */
  readonly commitHeld?: string | undefined;
  /** More about it, behind an (i). */
  readonly commitHeldHint?: string | undefined;
}) {
  const { t } = useTranslation();
  const { hidden, state, refetch } = useCheckoutGitState(specId);
  if (hidden) {
    return null;
  }

  const count = state?.files.length ?? 0;
  const commitHeld = state?.merging ? undefined : heldReason;
  const blocker = state && !commitHeld ? blockerLine(t, state) : undefined;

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
          state && count === 0 && !state.incomplete ? (
            <span className="flex items-center gap-1.5 text-body-sm text-content-secondary">
              <Icon
                name={state.merging ? 'triangle-alert' : 'circle-check'}
                size="sm"
                className={state.merging ? 'text-status-attention' : 'text-status-success'}
              />
              {/* Conflicts all resolved to the branch's own version change no file. */}
              {state.merging ? t('git.panel.mergeInProgress') : t('git.repository.upToDate')}
            </span>
          ) : undefined
        }
      />
      {state ? (
        <>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm">
            <Fact label={t('git.repository.branch')} value={state.branch} />
            {state.base ? <Fact label={t('git.repository.base')} value={state.base} /> : null}
          </dl>
          {count > 0 || state.incomplete ? (
            <div className="flex min-w-0 items-start gap-3 border-t border-divider pt-3">
              <productIcons.uncommittedFiles
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-content-muted"
              />
              <div className="grid min-w-0 flex-1 gap-0.5">
                <Typography as="p" variant="body-sm" className="font-medium text-content-primary">
                  {t('git.repository.uncommitted', { count })}
                </Typography>
                {count > 0 ? (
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
                {commitHeld && commitHeldHint && count > 0 ? (
                  <Typography
                    as="p"
                    variant="body-sm"
                    className="flex items-center text-content-secondary"
                    data-repository-commit-held=""
                  >
                    <span>{commitHeld}</span>
                    <Popover>
                      <PopoverTrigger asChild>
                        <IconButton
                          icon="info"
                          size="xs"
                          variant="ghost"
                          aria-label={t('git.repository.aboutCommitHeld')}
                          className="-my-1 ml-0.5"
                        />
                      </PopoverTrigger>
                      <PopoverContent
                        align="start"
                        collisionPadding={16}
                        aria-label={t('git.repository.aboutCommitHeld')}
                        className="w-72 p-3"
                      >
                        <Typography as="p" variant="body-sm" className="text-content-secondary">
                          {commitHeldHint}
                        </Typography>
                      </PopoverContent>
                    </Popover>
                  </Typography>
                ) : commitHeld && count > 0 ? (
                  <InlineNote tone="info" data-repository-commit-held="">
                    {commitHeld}
                  </InlineNote>
                ) : null}
                {state.incomplete || blocker ? (
                  // The standard warning, only while an action is really blocked.
                  <InlineNote tone="attention" data-repository-blocker="">
                    {state.incomplete ? t('git.repository.incomplete') : blocker}
                  </InlineNote>
                ) : null}
              </div>
              {!state.incomplete && !state.merging && count > 0 ? (
                <Button
                  size="sm"
                  // A disabled action is never the page's primary.
                  variant={commitHeld === undefined ? commitEmphasis : 'secondary'}
                  leadingIcon={productIcons.commit}
                  onClick={onCommit}
                  disabled={commitHeld !== undefined}
                >
                  {t('git.repository.commit')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {pullRequest ? (
            <div className="flex min-w-0 items-center justify-between gap-3 border-t border-divider pt-3 text-body-sm">
              <span className="text-content-primary">
                {t('common.pullRequestNumber', { number: pullRequest.number })}
              </span>
              <TextAction onClick={pullRequest.onViewChanges}>
                {t('git.repository.viewChanges')}
              </TextAction>
            </div>
          ) : null}
        </>
      ) : (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('git.repository.failed')}{' '}
          <TextAction onClick={() => void refetch()}>{t('common.retry')}</TextAction>
        </Typography>
      )}
    </WorkspaceSection>
  );
}
