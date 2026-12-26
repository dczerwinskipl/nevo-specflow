import { useEffect, useId, useState, type ReactNode } from 'react';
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
  Collapsible,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineNote,
  Spinner,
  Typography,
} from '@nevo/ui';
import type { BranchUpdateConsequence, BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { Note } from './StatusParts';
import { CopyableIdentifier } from '../../../shared/clipboard/CopyableIdentifier';
import { FullPath, PathList } from './paths';
import { sourceName } from './source';

type StartPoint = Extract<NonNullable<BranchUpdatePreview['startPoint']>, { status: 'available' }>;

/** The warnings an update carries, the same in Update branch and Update from start point. */
function ConsequenceNotes({
  consequences,
  integration,
}: {
  readonly consequences: readonly BranchUpdateConsequence[];
  readonly integration: string;
}) {
  const { t } = useTranslation();

  return (
    <>
      {consequences.map((consequence) => {
        switch (consequence.kind) {
          case 'documents-pending':
            return (
              <InlineNote key={consequence.kind} tone="info" data-branch-update-documents="">
                {t('git.branchUpdate.documentsPending', { count: consequence.count })}
              </InlineNote>
            );
          case 'shared-checkout':
            return (
              <InlineNote key={consequence.kind} tone="info">
                {t('git.branchUpdate.otherSpecsCount', { count: consequence.specIds.length })}
              </InlineNote>
            );
          case 'secured-work-restore':
            return (
              <div
                key={consequence.kind}
                className="grid gap-1"
                data-branch-update-stash-warning=""
              >
                <InlineNote tone="attention" icon="archive">
                  <span className="grid gap-0.5">
                    <span className="font-medium text-content-primary">
                      {t('git.branchUpdate.stashWarning', { count: consequence.work.length })}
                    </span>
                    <span>{t('git.branchUpdate.stashWarningBody', { integration })}</span>
                  </span>
                </InlineNote>
                <div className="pl-6">
                  <Collapsible density="inline" className="text-content-secondary">
                    <Collapsible.Trigger>{t('git.branchUpdate.viewStashes')}</Collapsible.Trigger>
                    <Collapsible.Content>
                      <div className="grid gap-2">
                        {consequence.work.map((work) => (
                          <div key={work.ref} className="grid gap-0.5">
                            <span className="text-content-primary">{work.stepTitle}</span>
                            <PathList paths={work.paths} />
                          </div>
                        ))}
                      </div>
                    </Collapsible.Content>
                  </Collapsible>
                </div>
              </div>
            );
          case 'project-home': {
            const runs = consequence.pinnedRuns ?? [];

            return (
              <div key={consequence.kind} className="grid gap-1" data-branch-update-project-home="">
                <Note
                  tone="attention"
                  title={t('git.branchUpdate.projectHomeWarning', { count: consequence.count })}
                >
                  {runs.length > 0 ? t('git.branchUpdate.runsStop', { count: runs.length }) : null}
                </Note>
                <div className="pl-6">
                  <Collapsible density="inline" className="text-content-secondary">
                    <Collapsible.Trigger>{t('git.branchUpdate.viewDetails')}</Collapsible.Trigger>
                    <Collapsible.Content>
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
                    </Collapsible.Content>
                  </Collapsible>
                </div>
              </div>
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
  children,
  footer,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  /** The id of the content that describes the dialog, where there is no `description`. */
  readonly describedBy?: string;
  readonly children: ReactNode;
  readonly footer: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Without a description: what describes it instead, or no dangling reference to one. */}
      <DialogContent {...(description === undefined ? { 'aria-describedby': describedBy } : {})}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {/* A long dialog on a low screen: a clear edge while more content is below. */}
        <DialogBody className="grid gap-3 text-body-sm data-[more=true]:border-b-border-strong">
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
    <InlineNote tone="attention" data-branch-update-stale="">
      <span className="flex flex-wrap items-center gap-x-2">
        <span className="font-medium text-content-primary">
          {t('git.branchUpdate.previewStale')}
        </span>
        <TextAction onClick={onRefresh}>{t('git.branchUpdate.refresh')}</TextAction>
      </span>
    </InlineNote>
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

/**
 * The confirmation of Update branch, and of Pull and merge (its own `title` and `confirm`): what
 * merges into what, and its consequences. A merge of the branch's own upstream says only what comes.
 */
export function BranchUpdatePreviewDialog({
  open,
  title,
  confirm,
  preview,
  pending,
  progress,
  stale,
  refreshing,
  notice,
  blockers,
  onCancel,
  onConfirm,
  onRefresh,
}: {
  readonly open: boolean;
  readonly title?: string;
  readonly confirm?: string;
  readonly preview: BranchUpdatePreview;
  readonly pending: boolean;
  /** What the update request does now, shown at the top while it is pending. */
  readonly progress?: ReactNode;
  /** The branch or the integration branch moved since this preview was read. */
  readonly stale: boolean;
  /** What is read again before the update can be confirmed ("Fetching from origin…"). */
  readonly refreshing?: string | undefined;
  /** Why it could not be read again: what the dialog shows is the last state fetched. */
  readonly notice?: ReactNode;
  /** The preview's blockers, one line each: a preview read under the open dialog may bring them. */
  readonly blockers: ReactNode;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const integration = preview.integration ? sourceName(preview.integration) : '';
  const upstream = preview.integration?.source === 'upstream';
  const bothSides = preview.relation?.bothSides.count ?? 0;
  const summaryId = useId();
  const blocked = pending || stale || refreshing !== undefined || preview.blockers.length > 0;

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}
      title={title ?? t('git.branchUpdate.previewTitle')}
      {...(upstream
        ? { describedBy: summaryId }
        : {
            description: t('git.branchUpdate.previewDescription', {
              integration,
              branch: preview.branch ?? '',
            }),
          })}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button
            variant={blocked ? 'secondary' : 'primary'}
            disabled={blocked}
            aria-busy={pending}
            onClick={onConfirm}
          >
            {pending ? t('git.branchUpdate.updating') : (confirm ?? t('git.branchUpdate.update'))}
          </Button>
        </>
      }
    >
      {pending ? progress : null}
      {refreshing ? <Refreshing label={refreshing} /> : notice}
      {stale ? <StaleNote onRefresh={onRefresh} /> : null}
      {preview.blockers.length > 0 ? blockers : null}
      {upstream ? (
        <>
          <p id={summaryId} className="text-content-primary">
            {t('git.remote.commitsFrom', {
              count: preview.relation?.behind ?? 0,
              remote: preview.integration?.remote ?? '',
            })}
            {bothSides > 0 ? ` · ${t('git.branchUpdate.bothSides', { count: bothSides })}` : null}
          </p>
          {bothSides > 0 ? (
            <p className="text-content-secondary">{t('git.remote.mergeConflicts')}</p>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-content-secondary">
            {t('git.branchUpdate.newCommits', {
              count: preview.relation?.behind ?? 0,
              integration,
            })}{' '}
            · {t('git.branchUpdate.bothSides', { count: bothSides })}
          </p>
          <InlineNote tone="info" icon={productIcons.commit}>
            <span className="grid gap-0.5">
              <span className="font-medium text-content-primary">
                {t('git.branchUpdate.previewCommit')}
              </span>
              <span>{t('git.branchUpdate.previewConflicts')}</span>
            </span>
          </InlineNote>
        </>
      )}
      <ConsequenceNotes consequences={preview.consequences} integration={integration} />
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
  stale,
  refreshing,
  notice,
  blockers,
  onCancel,
  onConfirm,
  onRefresh,
}: {
  readonly open: boolean;
  readonly preview: BranchUpdatePreview;
  readonly startPoint: StartPoint;
  readonly pending: boolean;
  /** What the update request does now, shown at the top while it is pending. */
  readonly progress?: ReactNode;
  /** The branch or the integration branch moved since this preview was read. */
  readonly stale: boolean;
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
    !consented || pending || stale || refreshing !== undefined || preview.blockers.length > 0;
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
      title={t('git.branchUpdate.startPointTitle')}
      description={t('git.branchUpdate.startPointDescription', {
        integration,
        branch: preview.branch ?? '',
        commit,
      })}
      footer={
        <>
          <Button variant="secondary" disabled={pending} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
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
      {pending ? progress : null}
      {refreshing ? <Refreshing label={refreshing} /> : notice}
      {stale ? <StaleNote onRefresh={onRefresh} /> : null}
      {preview.blockers.length > 0 ? blockers : null}
      <BothSidesFigures
        normal={preview.relation?.bothSides.count ?? 0}
        startPoint={startPoint.bothSides.count}
      />
      <div className="grid gap-1" data-branch-update-skipped="">
        <Note
          tone={lost > 0 ? 'danger' : 'attention'}
          title={
            lost > 0
              ? t('git.branchUpdate.workLost', { count: lost })
              : t('git.branchUpdate.startPointSkips', { count: files.length, integration, commit })
          }
        >
          {lost > 0
            ? `${t('git.branchUpdate.startPointSkips', { count: files.length, integration, commit })} ${t('git.branchUpdate.startPointSkipsBody', { integration })}`
            : t('git.branchUpdate.startPointReplaced', { integration })}
        </Note>
        <div className="pl-6">
          <Collapsible density="inline" className="text-content-secondary">
            <Collapsible.Trigger>
              {t('git.branchUpdate.viewFiles', { count: files.length })}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <div className="grid gap-2">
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
            </Collapsible.Content>
          </Collapsible>
        </div>
      </div>
      <ConsequenceNotes consequences={startPoint.consequences} integration={integration} />
      {startPoint.inLocalIntegration ? (
        <Note
          tone="attention"
          title={t('git.branchUpdate.startPointUnpushed', {
            integration: localIntegration,
            commit,
          })}
        >
          {t('git.branchUpdate.startPointUnpushedBody', {
            remote: preview.integration?.remote ?? '',
            integration: localIntegration,
          })}
        </Note>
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
  resolved,
  outside,
  stopsAgent = false,
}: {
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
        {t('git.branchUpdate.abortBody')}
      </span>
      {resolved.length > 0 ? (
        <span className="grid gap-1" data-branch-update-abort-edits="">
          <span className="font-medium text-content-primary">
            {t('git.branchUpdate.workLost', { count: resolved.length })}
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
  pending,
  ready = true,
  onCancel,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly body: ReactNode;
  readonly confirm: string;
  readonly pending: boolean;
  /** What the confirmation is about is read: until then Confirm waits. */
  readonly ready?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useTranslation();

  return (
    <AlertDialog open={open} onOpenChange={(next) => (!next && !pending ? onCancel() : undefined)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            {/* A long list scrolls inside; the actions stay on screen. */}
            <div className="grid max-h-[55dvh] gap-2 overflow-y-auto pr-1">{body}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary" disabled={pending}>
              {t('common.cancel')}
            </Button>
          </AlertDialogCancel>
          <Button
            variant="destructive"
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
