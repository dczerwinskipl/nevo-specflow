import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  CheckboxField,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineNote,
  Spinner,
  Typography,
  cn,
} from '@nevo/ui';
import type {
  BranchUpdateConsequence,
  BranchUpdatePreview,
  TakenBackChoice,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { Details, TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { CopyableIdentifier } from '../../../shared/clipboard/CopyableIdentifier';
import { RewrittenRow, TakenBackQuestion } from './MergedWork';
import { FullPath, PathList } from './paths';
import { sourceName, targetName } from './source';
import { useTakenBackChoice } from './useTakenBackChoice';

type StartPoint = Extract<NonNullable<BranchUpdatePreview['startPoint']>, { status: 'available' }>;

/** What the owner should not miss before the update; the others are plain facts about it. */
const isWarning = ({ kind }: BranchUpdateConsequence) =>
  kind === 'secured-work-restore' || kind === 'project-home';

/**
 * What an update also does, the same in Update branch and Update from start point. A dialog has one
 * status: the first warning is it, unless the dialog already says one (`plain`); the rest are lines
 * without an icon.
 */
function ConsequenceNotes({
  consequences,
  integration,
  plain,
}: {
  readonly consequences: readonly BranchUpdateConsequence[];
  readonly integration: string;
  readonly plain: boolean;
}) {
  const { t } = useTranslation();
  const status = plain ? undefined : consequences.find(isWarning);
  const rows = consequences.filter((consequence) => consequence !== status);

  return (
    <>
      {[...(status ? [status] : []), ...rows].map((consequence) => {
        const main = consequence === status;
        switch (consequence.kind) {
          case 'documents-pending':
            return (
              <InlineNote key={consequence.kind} icon={null} data-branch-update-documents="">
                {t('git.branchUpdate.documentsPending', { count: consequence.count })}
              </InlineNote>
            );
          case 'shared-checkout':
            return (
              <InlineNote key={consequence.kind} icon={null}>
                {t('git.branchUpdate.otherSpecsCount', { count: consequence.specIds.length })}
              </InlineNote>
            );
          case 'secured-work-restore': {
            const says = t('git.branchUpdate.stashWarning', { count: consequence.work.length });

            return (
              <InlineNote
                key={consequence.kind}
                {...(main
                  ? { tone: 'attention' as const, icon: 'archive' as const, title: says }
                  : { icon: null })}
                details={
                  <Details label={t('git.branchUpdate.viewStashes')}>
                    <div className="grid gap-2">
                      <p>{t('git.branchUpdate.stashWarningBody', { integration })}</p>
                      {consequence.work.map((work) => (
                        <div key={work.ref} className="grid gap-0.5">
                          <span className="text-content-primary">{work.stepTitle}</span>
                          <PathList paths={work.paths} />
                        </div>
                      ))}
                    </div>
                  </Details>
                }
                data-branch-update-stash-warning=""
              >
                {main ? null : says}
              </InlineNote>
            );
          }

          case 'project-home': {
            const runs = consequence.pinnedRuns ?? [];
            const says = t('git.branchUpdate.projectHomeWarning', { count: consequence.count });
            const stops =
              runs.length > 0 ? t('git.branchUpdate.runsStop', { count: runs.length }) : null;

            return (
              <InlineNote
                key={consequence.kind}
                {...(main ? { tone: 'attention' as const, title: says } : { icon: null })}
                details={
                  <Details label={t('git.branchUpdate.viewDetails')}>
                    <div className="grid gap-2">
                      <div className="grid gap-0.5">
                        <Typography as="p" variant="label-sm">
                          {t('git.branchUpdate.filesHeading')}
                        </Typography>
                        <PathList paths={consequence.paths} />
                      </div>
                      {runs.length > 0 ? (
                        <div className="grid gap-0.5">
                          <Typography as="p" variant="label-sm">
                            {t('git.branchUpdate.runsHeading')}
                          </Typography>
                          <ul className="grid gap-0.5">
                            {runs.map((run) => (
                              <li key={`${run.specId}-${run.taskId ?? ''}-${run.workflowId}`}>
                                {[run.workflowId, run.step].filter(Boolean).join(' · ')}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  </Details>
                }
                data-branch-update-project-home=""
              >
                {main ? stops : [says, stops].filter(Boolean).join(' ')}
              </InlineNote>
            );
          }

          default:
            return null;
        }
      })}
    </>
  );
}

/** The footer of a long dialog: always in view, the body scrolls above it (8.2). */
export function LongDialog({
  open,
  onOpenChange,
  title,
  description,
  describedBy,
  onCloseAutoFocus,
  children,
  footer,
  fixedSize = false,
  showClose = true,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  /** The id of the content that describes the dialog, where there is no `description`. */
  readonly describedBy?: string;
  /** Moves the focus once the dialog is gone (`preventDefault` first). */
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
  readonly children: ReactNode;
  readonly footer: ReactNode;
  /** One size whatever it shows; the content is a flex column that fills the body. */
  readonly fixedSize?: boolean;
  /** Off while it cannot be closed: there is no X that does nothing. */
  readonly showClose?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Without a description: what describes it instead, or no dangling reference to one. */}
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        showClose={showClose}
        className={
          fixedSize
            ? 'h-[min(48rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] sm:h-[min(44rem,calc(100dvh-2rem))]'
            : undefined
        }
        {...(description === undefined ? { 'aria-describedby': describedBy } : {})}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : (
            <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
          )}
        </DialogHeader>
        {/* A long dialog on a low screen: a clear edge while more content is below. */}
        <DialogBody
          className={cn(
            'text-body-sm data-[more=true]:border-b-border-strong',
            fixedSize ? 'flex flex-1 flex-col' : 'grid gap-4',
          )}
        >
          {children}
        </DialogBody>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The preview a dialog shows changed since it was read: Refresh reads it again. */
function StaleNote({ onRefresh }: { readonly onRefresh: () => void }) {
  const { t } = useTranslation();

  return (
    <InlineNote
      tone="attention"
      title={t('git.branchUpdate.previewStale')}
      actions={<TextAction onClick={onRefresh}>{t('git.branchUpdate.refresh')}</TextAction>}
      data-branch-update-stale=""
    />
  );
}

/** The branch could not be read again after an operation: Check again reads it. */
function UnreadNote({ onRefresh }: { readonly onRefresh: () => void }) {
  const { t } = useTranslation();

  return (
    <InlineNote
      tone="attention"
      title={t('git.branchUpdate.statusFailed')}
      actions={<TextAction onClick={onRefresh}>{t('git.branchUpdate.checkAgain')}</TextAction>}
      data-branch-update-unread=""
    />
  );
}

/**
 * Why the preview a dialog shows cannot be confirmed: the branch or the integration branch moved
 * since it was read, or it is older than the last operation of the page and could not be read again.
 */
export type OutdatedPreview = 'changed' | 'unread' | undefined;

/**
 * The one status of an update dialog: the preview is out of date (Refresh reads everything again),
 * the branch could not be read or fetched again (what is shown is the last state), or the update is
 * held. Under an unread branch the reasons that hold the update are lines without an icon.
 */
function statusOf({
  outdated,
  onRefresh,
  preview,
  blockers,
  refreshing,
  notice,
}: {
  readonly outdated: OutdatedPreview;
  readonly onRefresh: () => void;
  readonly preview: Pick<BranchUpdatePreview, 'blockers'>;
  readonly blockers: ReactNode;
  readonly refreshing: string | undefined;
  readonly notice: ReactNode;
}): ReactNode {
  if (outdated) {
    return outdated === 'changed' ? (
      <StaleNote onRefresh={onRefresh} />
    ) : (
      <UnreadNote onRefresh={onRefresh} />
    );
  }

  const unread = refreshing ? undefined : notice;
  if (preview.blockers.length === 0) {
    return unread;
  }

  return unread ? (
    <>
      {unread}
      <div className="grid gap-1.5 pl-5.5">{blockers}</div>
    </>
  ) : (
    blockers
  );
}

/**
 * What a dialog asks, or in its place the progress of what was confirmed. The dialog keeps its size
 * and stays until its operation ends.
 */
function UnlessRunning({
  progress,
  children,
}: {
  /** Absent while nothing runs. */
  readonly progress: ReactNode;
  readonly children: ReactNode;
}) {
  const isRunning = progress !== undefined;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] *:[grid-area:1/1]">
      {isRunning ? <div>{progress}</div> : null}
      <div className={cn('grid content-start gap-4', isRunning && 'invisible')} inert={isRunning}>
        {children}
      </div>
    </div>
  );
}

function Refreshing({ label }: { readonly label: string }) {
  return (
    <p className="flex items-center gap-2 text-content-secondary" role="status">
      <Spinner size="sm" />
      {label}
    </p>
  );
}

/** What the confirmation of an update asks about. `consequences`: only of a Specification's branch. */
export type AskedPreview = Pick<
  BranchUpdatePreview,
  'blockers' | 'branch' | 'integration' | 'merged' | 'mergedUnknown' | 'relation' | 'replacedHere'
> &
  Partial<Pick<BranchUpdatePreview, 'consequences' | 'fingerprint'>>;

/**
 * The confirmation of Update branch, and of Pull and merge (its own `title` and `confirm`): what
 * merges into what, and its consequences. A merge of the branch's own upstream says only what comes.
 */
export function BranchUpdatePreviewDialog({
  open,
  title,
  confirm,
  preview,
  willConflict,
  changesNothing = false,
  pending,
  progress,
  outdated,
  refreshing,
  notice,
  blockers,
  onCancel,
  onConfirm,
  onRefresh,
  onCloseAutoFocus,
}: {
  readonly open: boolean;
  readonly title?: string;
  readonly confirm?: string;
  readonly preview: AskedPreview;
  /** In how many files the merge would stop, once Git found it out for this preview. */
  readonly willConflict?: number | undefined;
  /** A conflict ends the update and leaves nothing to resolve here: with a known one it cannot run. */
  readonly changesNothing?: boolean;
  readonly pending: boolean;
  /** What the update request does now, in the place of what was asked while it is pending. */
  readonly progress?: ReactNode;
  readonly outdated: OutdatedPreview;
  /** What is read again before the update can be confirmed ("Fetching from origin…"). */
  readonly refreshing?: string | undefined;
  /** Why it could not be read again: what the dialog shows is the last state fetched. */
  readonly notice?: ReactNode;
  /** The preview's blockers, one line each: a preview read under the open dialog may bring them. */
  readonly blockers: ReactNode;
  readonly onCancel: () => void;
  /** With what to do with work the integration branch took back, when the preview asks. */
  readonly onConfirm: (takenBack: TakenBackChoice | undefined) => void;
  readonly onRefresh: () => void;
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  const { t } = useTranslation();
  const answer = useTakenBackChoice(preview, open);
  const options = useRef<HTMLDivElement>(null);
  // Asked only about an update that can run: what holds it, or a newer preview, comes first.
  const merged = outdated || preview.blockers.length > 0 ? undefined : preview.merged;
  const takenBack = merged?.takenBack;
  const choice = takenBack && (takenBack.canKeep ? answer.choice : 'remove');
  const isMissing = takenBack !== undefined && choice === undefined;
  const update = () => {
    if (isMissing) {
      answer.onMissing();
      options.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
    } else {
      onConfirm(choice);
    }
  };

  // The preview itself is the one of `keep`, or of `remove` when that is all there is. So it is before
  // a choice.
  const consequences =
    takenBack && choice === 'remove' ? takenBack.remove.consequences : (preview.consequences ?? []);
  const integration = preview.integration ? targetName(preview.integration) : '';
  const integrationBranch = preview.integration?.branch ?? '';
  const rewritten = merged?.rewritten ? (
    <RewrittenRow
      rewritten={merged.rewritten}
      references={merged.references}
      integration={integrationBranch}
    />
  ) : null;
  const mergedUnknown = preview.mergedUnknown ? (
    <p className="text-content-secondary" data-branch-update-merged-unknown="">
      {t('git.branchUpdate.mergedUnknown', { integration })}
    </p>
  ) : null;
  const questionId = useId();
  const upstream = preview.integration?.source === 'upstream';
  const bothSides = preview.relation?.bothSides.count ?? 0;
  const summaryId = useId();
  // Kept work that the integration branch took back is merged in another way than the one Git tried:
  // where the dialog asks about it, nobody knows yet whether that one stops.
  const documents = consequences.find(({ kind }) => kind === 'documents-pending');
  // Changes of documents are committed first, and Git has not tried the merge with them.
  const known =
    upstream || takenBack || (documents && willConflict === 0) ? undefined : willConflict;
  const blocked =
    pending ||
    outdated !== undefined ||
    refreshing !== undefined ||
    preview.blockers.length > 0 ||
    (changesNothing && Boolean(known));
  const status = statusOf({
    outdated,
    onRefresh,
    preview,
    blockers,
    refreshing,
    notice,
  });
  const warnings = consequences.filter(isWarning);
  const conflictStatus = known ? (
    <InlineNote
      tone="attention"
      title={t('git.branchUpdate.willConflict', { count: known })}
      data-branch-update-will-conflict=""
    >
      {changesNothing
        ? t('git.branchUpdate.byName.resolveInGit')
        : t('git.branchUpdate.willStop', { count: known })}
    </InlineNote>
  ) : undefined;
  const shared = consequences.filter(({ kind }) => kind === 'shared-checkout');
  // A merge of the branch's own upstream says only what comes.
  const commits = !upstream;
  const commitIsStatus = commits && !status && !conflictStatus && warnings.length === 0;
  const details = [
    commits && !commitIsStatus && !conflictStatus && !takenBack
      ? t('git.branchUpdate.previewCommit')
      : undefined,
    commits && (takenBack || (known === undefined && (bothSides > 0 || documents)))
      ? t(
          changesNothing
            ? 'git.branchUpdate.byName.previewConflicts'
            : 'git.branchUpdate.previewConflicts',
        )
      : undefined,
    documents?.kind === 'documents-pending'
      ? t('git.branchUpdate.documentsPending', { count: documents.count })
      : undefined,
  ].filter((line) => line !== undefined);

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}
      showClose={!pending}
      onCloseAutoFocus={onCloseAutoFocus}
      title={title ?? t('git.branchUpdate.previewTitle')}
      {...(upstream || takenBack
        ? { describedBy: takenBack ? questionId : summaryId }
        : {
            description: t('git.branchUpdate.previewDescription', {
              integration,
              branch: preview.branch ?? '',
            }),
          })}
      footer={
        <>
          <DialogDismiss disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </DialogDismiss>
          <Button
            variant={blocked ? 'secondary' : 'primary'}
            disabled={blocked}
            aria-busy={pending}
            onClick={update}
          >
            {pending
              ? t('git.branchUpdate.updating')
              : choice === 'remove'
                ? t('git.branchUpdate.takenBack.confirmRemove')
                : (confirm ?? t('git.branchUpdate.update'))}
          </Button>
        </>
      }
    >
      <UnlessRunning progress={pending ? progress : undefined}>
        {refreshing ? <Refreshing label={refreshing} /> : null}
        {status ?? conflictStatus}
        {takenBack ? (
          <div className="grid min-w-0 gap-6 not-first:mt-2" id={questionId}>
            <TakenBackQuestion
              takenBack={takenBack}
              integration={integrationBranch}
              plain={Boolean(status)}
              choice={choice}
              missing={answer.missing}
              options={options}
              // A new preview is on its way: what it asks may differ.
              disabled={pending || refreshing !== undefined}
              onChoice={answer.choose}
            />
            <div className="grid gap-2 empty:hidden">
              <ConsequenceNotes
                consequences={[...warnings, ...shared]}
                integration={integration}
                plain
              />
            </div>
            <div className="grid gap-2 empty:hidden">
              {mergedUnknown}
              {rewritten}
            </div>
          </div>
        ) : (
          <>
            <ConsequenceNotes
              consequences={warnings}
              integration={integration}
              plain={Boolean(status ?? conflictStatus)}
            />
            {commitIsStatus ? (
              <InlineNote icon={productIcons.commit} title={t('git.branchUpdate.previewCommit')} />
            ) : null}
            <div className="grid gap-2" data-branch-update-facts="">
              {upstream ? (
                <p id={summaryId} className="text-content-primary">
                  {t('git.remote.commitsFrom', {
                    count: preview.relation?.behind ?? 0,
                    remote: preview.integration?.remote ?? '',
                  })}
                  {bothSides > 0
                    ? ` · ${t('git.branchUpdate.bothSides', { count: bothSides })}`
                    : null}
                </p>
              ) : (
                <p className="text-content-secondary">
                  {t(
                    known === undefined
                      ? 'git.branchUpdate.newCommits'
                      : known > 0
                        ? 'git.branchUpdate.newCommitsNoPush'
                        : 'git.branchUpdate.newCommitsClean',
                    { count: preview.relation?.behind ?? 0, integration },
                  )}
                  {known === undefined && bothSides > 0
                    ? ` · ${t('git.branchUpdate.bothSides', { count: bothSides })}`
                    : null}
                </p>
              )}
              {upstream && bothSides > 0 ? (
                <p className="text-content-secondary">{t('git.remote.mergeConflicts')}</p>
              ) : null}
              {preview.replacedHere ? (
                <p className="text-content-secondary">{t('git.remote.replacedHere')}</p>
              ) : null}
              <ConsequenceNotes consequences={shared} integration={integration} plain />
              {mergedUnknown}
              {rewritten}
            </div>
          </>
        )}
        {details.length > 0 ? (
          <Details label={t('git.branchUpdate.details')}>
            <div className="grid gap-1" data-branch-update-details="">
              {details.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </Details>
        ) : null}
      </UnlessRunning>
    </LongDialog>
  );
}

/** The two figures the start point exists for: files changed on both sides, either way. */
function BothSidesFigures({
  normal,
  startPoint,
}: {
  readonly normal: number;
  readonly startPoint: number;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1.5" data-branch-update-figures="">
      <span className="text-content-secondary">{t('git.branchUpdate.figuresHeading')}</span>
      <dl className="m-0 grid grid-cols-2 gap-4">
        {(
          [
            [t('git.branchUpdate.figureNormal'), normal],
            [t('git.branchUpdate.figureStartPoint'), startPoint],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="grid gap-0.5">
            <dd className="m-0">
              <Typography as="span" variant="title-lg" className="text-content-primary">
                {value}
              </Typography>
            </dd>
            <dt className="text-content-muted">{label}</dt>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The advanced Update from start point (ADR 0038 D11): the two figures it is for, the files whose
 * integration-branch version wins, each with what the Engine verified of it, the same warnings as
 * Update branch, the owner's explicit assertion and a destructive confirm. Never presented as a
 * detected squash.
 */
/** The owner's start-point assertion, bound to the preview and the start commit it was given for. */
export interface StartPointConsent {
  readonly previewFingerprint: string;
  readonly startCommit: string;
}

export function StartPointDialog({
  open,
  preview,
  startPoint,
  pending,
  progress,
  outdated,
  refreshing,
  notice,
  blockers,
  onCancel,
  onConfirm,
  onRefresh,
  onCloseAutoFocus,
}: {
  readonly open: boolean;
  readonly preview: BranchUpdatePreview;
  readonly startPoint: StartPoint;
  readonly pending: boolean;
  /** What the update request does now, in the place of what was asked while it is pending. */
  readonly progress?: ReactNode;
  readonly outdated: OutdatedPreview;
  /** What is read again before the update can be confirmed ("Fetching from origin…"). */
  readonly refreshing?: string | undefined;
  /** Why it could not be read again: what the dialog shows is the last state fetched. */
  readonly notice?: ReactNode;
  /** The preview's blockers, one line each: a preview read under the open dialog may bring them. */
  readonly blockers: ReactNode;
  readonly onCancel: () => void;
  /** With the preview and the start commit the owner's assertion was given for. */
  readonly onConfirm: (consent: StartPointConsent) => void;
  readonly onRefresh: () => void;
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  const { t } = useTranslation();
  // The assertion is about this start commit in this preview: a new preview, another start commit
  // or a new opening of the dialog asks for it again. Update sends the preview it was given for,
  // so a preview that changed meanwhile is refused as stale by the Engine.
  const [consent, setConsent] = useState<StartPointConsent | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      setConsent(undefined);
    }
  }, [open]);
  const consented =
    open &&
    consent?.previewFingerprint === preview.fingerprint &&
    consent.startCommit === startPoint.startCommit;
  const blocked =
    !consented ||
    pending ||
    outdated !== undefined ||
    refreshing !== undefined ||
    preview.blockers.length > 0;
  const status = statusOf({ outdated, onRefresh, preview, blockers, refreshing, notice });
  const integration = preview.integration ? sourceName(preview.integration) : '';
  const localIntegration = preview.integration?.branch ?? '';
  const commit = startPoint.startCommit.slice(0, 7);
  const files = startPoint.skipped;
  // Verified: the integration branch never changed these since the merge base, so the branch's
  // own changes to them are not there and are dropped.
  const lost = files.filter((file) => file.integrationUnchanged).length;

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}
      showClose={!pending}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('git.branchUpdate.startPointTitle')}
      description={t('git.branchUpdate.startPointDescription', {
        integration,
        branch: preview.branch ?? '',
        commit,
      })}
      footer={
        <>
          <DialogDismiss disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </DialogDismiss>
          <Button
            variant={blocked ? 'secondary' : 'destructive'}
            disabled={blocked}
            aria-busy={pending}
            onClick={() => (consent ? onConfirm(consent) : undefined)}
          >
            {t('git.branchUpdate.startPointConfirm')}
          </Button>
        </>
      }
    >
      <UnlessRunning progress={pending ? progress : undefined}>
        {refreshing ? <Refreshing label={refreshing} /> : null}
        {status}
        <BothSidesFigures
          normal={preview.relation?.bothSides.count ?? 0}
          startPoint={startPoint.bothSides.count}
        />
        <InlineNote
          tone={lost > 0 ? 'danger' : 'attention'}
          {...(status ? { icon: null } : {})}
          title={
            lost > 0
              ? t('git.branchUpdate.workLost', { count: lost })
              : t('git.branchUpdate.startPointSkips', { count: files.length, integration, commit })
          }
          details={
            <Details label={t('git.branchUpdate.viewFiles', { count: files.length })}>
              <div className="grid gap-2">
                <p>
                  {lost > 0
                    ? t('git.branchUpdate.startPointSkipsBody', { integration })
                    : t('git.branchUpdate.startPointReplaced', { integration })}
                </p>
                <ul className="grid gap-1" data-branch-update-skipped-files="">
                  {files.map((file) => (
                    <li key={file.path} className="grid min-w-0 gap-0.5">
                      <FullPath path={file.path} />
                      <span
                        className={
                          file.integrationUnchanged ? 'text-status-danger' : 'text-content-muted'
                        }
                      >
                        {file.integrationUnchanged
                          ? t('git.branchUpdate.skippedDropped', { integration })
                          : t('git.branchUpdate.skippedReplaced', { integration })}
                      </span>
                    </li>
                  ))}
                </ul>
                {preview.integration?.commit ? (
                  // How to see a file's differences locally (diffs in the app come with Changes).
                  <div className="grid gap-0.5">
                    <p>{t('git.branchUpdate.diffLocally')}</p>
                    <CopyableIdentifier
                      value={`git diff ${startPoint.startCommit} ${preview.integration.commit} -- <path>`}
                      copyLabel={t('git.branchUpdate.copyDiff')}
                      copiedLabel={t('workflowExecution.close.repository.copied')}
                      failedLabel={t('workflowExecution.close.repository.copyFailed')}
                    />
                  </div>
                ) : null}
                {startPoint.startedFrom ? (
                  <p>
                    {t('git.branchUpdate.startedFrom', {
                      startedFrom: startPoint.startedFrom,
                      commit,
                    })}
                  </p>
                ) : null}
              </div>
            </Details>
          }
          data-branch-update-skipped=""
        >
          {lost > 0
            ? t('git.branchUpdate.startPointSkips', { count: files.length, integration, commit })
            : null}
        </InlineNote>
        <ConsequenceNotes consequences={startPoint.consequences} integration={integration} plain />
        {startPoint.inLocalIntegration ? (
          <InlineNote
            icon={null}
            details={
              <Details label={t('git.branchUpdate.details')}>
                <p>
                  {t('git.branchUpdate.startPointUnpushedBody', {
                    remote: preview.integration?.remote ?? '',
                    integration: localIntegration,
                  })}
                </p>
              </Details>
            }
          >
            {t('git.branchUpdate.startPointUnpushed', { integration: localIntegration, commit })}
          </InlineNote>
        ) : null}
        <CheckboxField
          label={t('git.branchUpdate.consent', { commit, integration })}
          checked={consented}
          onCheckedChange={(next) =>
            setConsent(
              next === true
                ? { previewFingerprint: preview.fingerprint, startCommit: startPoint.startCommit }
                : undefined,
            )
          }
        />
      </UnlessRunning>
    </LongDialog>
  );
}

/** A change since the merge stopped, outside its conflicts, as the readiness names it. */
export interface OutsideChange {
  readonly path: string;
  readonly change: 'staged' | 'modified' | 'untracked';
}

/**
 * What Abort discards, from what the Engine read: the conflicted files edited since the merge
 * stopped and the changes outside the conflicts. New (untracked) files stay in place.
 */
export function AbortConsequences({
  target,
  resolved,
  outside,
  stopsAgent = false,
}: {
  /** What was being merged. */
  readonly target: string;
  readonly resolved: readonly string[];
  readonly outside: readonly OutsideChange[];
  /** Stop agent & abort: the agent's edits until it stops go with the merge. */
  readonly stopsAgent?: boolean;
}) {
  const { t } = useTranslation();
  const staged = outside.filter((change) => change.change === 'staged').map((c) => c.path);
  const modified = outside.filter((change) => change.change === 'modified').map((c) => c.path);
  const untracked = outside.filter((change) => change.change === 'untracked').map((c) => c.path);

  return (
    <>
      <span>
        {stopsAgent ? `${t('git.branchUpdate.stopAndAbortBody')} ` : ''}
        {t('git.branchUpdate.abortBody', { target })}
      </span>
      {resolved.length > 0 ? (
        <span className="grid gap-1" data-branch-update-abort-edits="">
          <span className="font-medium text-content-primary">
            {t('git.branchUpdate.abortResolved', { count: resolved.length })}
          </span>
          <PathList paths={resolved} />
        </span>
      ) : null}
      {staged.length > 0 ? (
        <span className="grid gap-1" data-branch-update-abort-staged="">
          <span className="font-medium text-content-primary">
            {t('git.branchUpdate.abortStaged', { count: staged.length })}
          </span>
          <PathList paths={staged} />
        </span>
      ) : null}
      {modified.length > 0 ? (
        <span className="grid gap-1" data-branch-update-abort-modified="">
          <span className="text-content-primary">
            {t('git.branchUpdate.abortModified', { count: modified.length })}
          </span>
          <PathList paths={modified} />
        </span>
      ) : null}
      <span className="grid gap-1" data-branch-update-abort-untracked="">
        <span>{t('git.branchUpdate.abortUntrackedStay')}</span>
        {untracked.length > 0 ? <PathList paths={untracked} /> : null}
      </span>
    </>
  );
}

/** A destructive confirmation: Abort… and Stop agent & abort…. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirm,
  variant = 'destructive',
  pending,
  ready = true,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly body: ReactNode;
  readonly confirm: string;
  /** `primary`: nothing is lost by it. */
  readonly variant?: 'destructive' | 'primary';
  readonly pending: boolean;
  /** What the confirmation is about is read: until then Confirm waits. */
  readonly ready?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
}) {
  const { t } = useTranslation();

  return (
    <AlertDialog open={open} onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            {/* A long list scrolls inside; the actions stay on screen. */}
            <div className="grid max-h-[55dvh] gap-2 overflow-y-auto pr-1">{body}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <DialogDismiss disabled={pending}>{t('common.cancel')}</DialogDismiss>
          </AlertDialogCancel>
          <Button
            variant={pending && variant === 'primary' ? 'secondary' : variant}
            disabled={pending || !ready}
            aria-busy={pending}
            onClick={onConfirm}
          >
            {confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
