import type { ReactNode } from 'react';
import { Button, CheckboxField, Icon, InlineNote, Spinner, Typography } from '@nevo/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { FullPath, PathList } from './paths';
import { ConflictFiles, ConflictHeadline, type OpenConflictFile } from './ConflictFiles';
import { Actions, Lead } from './StatusParts';
import type { CheckoutLinks, MergeActions, MergeView, ResolverView } from './statusView';

type ResolverStatus = 'working' | 'stopping' | 'stopped' | 'finished' | 'unknown';

/** Who resolves: the agent, its Session (a link) and its live state. */
function ResolverLine({
  resolver,
  status,
  onOpenSession,
}: {
  readonly resolver: ResolverView;
  readonly status: ResolverStatus;
  readonly onOpenSession: (sessionId: string) => void;
}) {
  const { t } = useTranslation();
  const busy = status === 'working' || status === 'stopping';

  return (
    // One line of text beside the mark: a long agent or Session name wraps inside it, and each
    // separator stays with the name before it.
    <div className="flex min-w-0 items-start gap-2 text-body-sm" data-branch-update-resolver="">
      <productIcons.agent
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-content-muted"
      />
      <p className="m-0 min-w-0 [overflow-wrap:anywhere]">
        {resolver.agent ? (
          <>
            <span className="text-content-primary">{resolver.agent}</span>
            <span className="text-content-muted"> · </span>
          </>
        ) : null}
        <TextAction onClick={() => onOpenSession(resolver.sessionId)}>
          {t('git.branchUpdate.resolverSession', { title: resolver.sessionTitle })}
        </TextAction>{' '}
        {/* The separator and the status move to the next line together, never the dot alone. */}
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-bottom text-content-secondary">
          <span className="text-content-muted">·</span>
          {busy ? <Spinner size="sm" /> : null}
          {status === 'working'
            ? t('git.branchUpdate.resolverWorking')
            : status === 'stopping'
              ? t('git.branchUpdate.resolverStopping')
              : status === 'stopped'
                ? t('git.branchUpdate.resolverStopped')
                : status === 'unknown'
                  ? t('git.branchUpdate.resolverUnknown')
                  : t('git.branchUpdate.resolverFinished')}
        </span>
      </p>
    </div>
  );
}

function Check({
  tone,
  children,
}: {
  readonly tone: 'passed' | 'failed' | 'pending';
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <li className="flex items-start gap-2">
      <Icon
        name={tone === 'passed' ? 'circle-check' : tone === 'failed' ? 'circle-alert' : 'info'}
        size="sm"
        decorative={false}
        aria-label={
          tone === 'passed'
            ? t('git.branchUpdate.checkPassed')
            : tone === 'failed'
              ? t('git.branchUpdate.checkFailed')
              : t('git.branchUpdate.checkOnContinue')
        }
        className={`mt-0.5 shrink-0 ${
          tone === 'passed'
            ? 'text-status-success'
            : tone === 'failed'
              ? 'text-status-attention'
              : 'text-content-muted'
        }`}
      />
      <div className="grid min-w-0 flex-1 gap-1">{children}</div>
    </li>
  );
}

/** Why Continue waits, in the order the owner fixes it; `undefined` once it can run. */
export function continueReason(t: TFunction, merge: MergeView): string | undefined {
  const readiness = merge.readiness;
  if (readiness === undefined || merge.rechecking === true) {
    return t('git.branchUpdate.checking');
  }

  const open = readiness.markersRemaining.length;
  const choose = readiness.choiceRequired.length;
  const staged = readiness.outsideChanges.filter((change) => change.change === 'staged');
  const outside = readiness.outsideChanges.filter((change) => change.change !== 'staged');

  return readiness.turnRunning
    ? t('git.branchUpdate.continueNeedsAgent')
    : open > 0
      ? t('git.branchUpdate.continueNeedsMarkers', { count: open })
      : choose > 0
        ? t('git.branchUpdate.continueNeedsChoice', { count: choose })
        : staged.length > 0
          ? t('git.branchUpdate.continueNeedsIndex')
          : outside.length > 0
            ? t('git.branchUpdate.continueNeedsOutside')
            : readiness.invalidAccept.length > 0 || readiness.invalidInclude.length > 0
              ? t('git.branchUpdate.continueChoiceStale')
              : !merge.reviewed
                ? t('git.branchUpdate.continueNeedsReview')
                : !readiness.ready
                  ? t('git.branchUpdate.checking')
                  : undefined;
}

/**
 * After resolution (locally or by an agent): what the Engine checks and the owner's review, which
 * the Engine cannot check (ADR 0038 D5). Continue needs both, and says what it waits for.
 */
function ReviewChecks({
  merge,
  actions,
}: {
  readonly merge: MergeView;
  readonly actions: MergeActions & CheckoutLinks;
}) {
  const { t } = useTranslation();
  const readiness = merge.readiness;
  // Text files keep markers; binary, delete/modify and rename need a version chosen.
  const markers = merge.conflicts.filter((file) => file.state === 'open');
  const choices = merge.conflicts.filter(
    (file) => file.state === 'choice-required' || file.state === 'accepted',
  );
  const choicesOpen = choices.filter((file) => file.state === 'choice-required');
  const staged = (readiness?.outsideChanges ?? []).filter((change) => change.change === 'staged');
  const outside = [
    ...(readiness?.outsideChanges ?? []).filter((change) => change.change !== 'staged'),
    ...(readiness?.included ?? []),
  ]
    .map((change) => change.path)
    .sort();
  const outsideOpen = outside.filter((path) => !merge.included.has(path));
  const rerere = readiness?.rerereResolved;

  return (
    <>
      <section className="grid gap-2" data-branch-update-checks="">
        <Typography as="h3" variant="label-md" className="text-content-primary">
          {t('git.branchUpdate.checksHeading')}
        </Typography>
        <ul className="grid gap-2 text-body-sm text-content-primary">
          {rerere !== undefined ? (
            <Check tone="pending">
              <span>{t('git.branchUpdate.rerereBody')}</span>
              {rerere.length > 0 ? <PathList paths={rerere} /> : null}
            </Check>
          ) : null}
          {markers.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.checkMarkersLeft', { count: markers.length })}</span>
              <PathList paths={markers.map((file) => file.path)} />
            </Check>
          ) : (
            <Check tone="passed">{t('git.branchUpdate.checkMarkers')}</Check>
          )}
          {choices.length > 0 ? (
            <Check tone={choicesOpen.length === 0 ? 'passed' : 'failed'}>
              <span>{t('git.branchUpdate.checkChoose', { count: choices.length })}</span>
              {choicesOpen.length > 0 ? (
                <span className="text-content-secondary">
                  {t('git.branchUpdate.checkChooseHint')}
                </span>
              ) : null}
              <ul className="grid gap-1.5 pt-1" data-branch-update-choices="">
                {choices.map((file) => (
                  <li key={file.path} className="grid min-w-0 gap-0.5">
                    <FullPath path={file.path} />
                    <CheckboxField
                      label={
                        file.present
                          ? t('git.branchUpdate.keepVersion')
                          : t('git.branchUpdate.keepDeletion')
                      }
                      aria-label={t('git.branchUpdate.keepAria', { path: file.path })}
                      // Accepted at an earlier Continue that was refused after staging: it stays
                      // accepted while the file is unchanged, so it is not the owner's to untick.
                      checked={merge.accepted.has(file.path) || file.state === 'accepted'}
                      disabled={file.state === 'accepted' && !merge.accepted.has(file.path)}
                      onCheckedChange={(next) => actions.onAccept(file.path, next === true)}
                    />
                  </li>
                ))}
              </ul>
            </Check>
          ) : null}
          {merge.conflicts.length > 0 ? (
            <Check tone="pending">{t('git.branchUpdate.checkUnmergedStaged')}</Check>
          ) : null}
          {staged.length > 0 ? (
            <Check tone="failed">
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              <span className="text-content-secondary">
                {t('git.branchUpdate.indexChangedWhy')}
              </span>
              <PathList paths={staged.map((change) => change.path)} />
            </Check>
          ) : null}
          {outside.length > 0 ? (
            <Check tone={outsideOpen.length === 0 ? 'passed' : 'failed'}>
              <span>{t('git.branchUpdate.outsideHeading')}</span>
              {outsideOpen.length > 0 ? (
                <span className="text-content-secondary">{t('git.branchUpdate.outsideHint')}</span>
              ) : null}
              <ul className="grid gap-1.5 pt-1" data-branch-update-outside="">
                {outside.map((path) => (
                  <li key={path}>
                    <CheckboxField
                      label={<FullPath path={path} />}
                      aria-label={t('git.branchUpdate.includeFile', { path })}
                      checked={merge.included.has(path)}
                      onCheckedChange={(next) => actions.onInclude(path, next === true)}
                    />
                  </li>
                ))}
              </ul>
            </Check>
          ) : null}
        </ul>
      </section>
      <section className="grid gap-2" data-branch-update-review="">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <Typography as="h3" variant="label-md" className="text-content-primary">
            {t('git.branchUpdate.reviewHeading')}
          </Typography>
          {actions.onViewChanges ? (
            <TextAction className="text-body-sm" onClick={actions.onViewChanges}>
              {t('git.repository.viewChanges')}
            </TextAction>
          ) : null}
        </div>
        <p className="text-body-sm text-content-secondary">{t('git.branchUpdate.reviewHint')}</p>
        <CheckboxField
          label={t('git.branchUpdate.reviewConfirm')}
          checked={merge.reviewed}
          onCheckedChange={(next) => actions.onReviewed(next === true)}
        />
      </section>
    </>
  );
}

/**
 * A merge in progress, in one order whatever its state: headline, what happened, who resolves,
 * the actions (with the reason a disabled Continue gives), then the conflicted files.
 */
export function MergeInProgress({
  merge,
  actions,
  files,
}: {
  readonly merge: MergeView;
  readonly actions: MergeActions & CheckoutLinks;
  readonly files: OpenConflictFile;
}) {
  const { t } = useTranslation();
  const open = merge.conflicts.filter((file) => file.state === 'open').length;
  const abort = (
    <Button variant="destructive" disabled={merge.busy === true} onClick={actions.onAbort}>
      {t('git.branchUpdate.abort')}
    </Button>
  );
  const resolveWithAgent = (lead: boolean) => (
    <Button
      variant={lead && merge.busy !== true ? 'primary' : 'secondary'}
      leadingIcon={productIcons.agent}
      disabled={merge.busy === true}
      onClick={actions.onResolveWithAgent}
    >
      {t('git.branchUpdate.resolveWithAgent')}
    </Button>
  );
  const reason = continueReason(t, merge);
  let body: ReactNode;

  if (merge.mode === 'conflicts') {
    body = merge.local ? (
      <>
        <p className="text-body-sm text-content-secondary" data-branch-update-local="">
          {t('git.branchUpdate.localHint')}
        </p>
        <Actions reason={t('git.branchUpdate.continueNeedsMarkers', { count: open })}>
          <Lead enabled={false} onClick={actions.onContinue}>
            {t('git.branchUpdate.continue')}
          </Lead>
          {resolveWithAgent(false)}
          {abort}
        </Actions>
      </>
    ) : (
      <Actions>
        {resolveWithAgent(true)}
        <Button
          variant="secondary"
          disabled={merge.busy === true}
          onClick={actions.onResolveLocally}
        >
          {t('git.branchUpdate.resolveLocally')}
        </Button>
        {abort}
      </Actions>
    );
  } else if (merge.mode === 'resolving') {
    const stopping = merge.stop === 'stopping';
    const waits = stopping || merge.busy === true;
    body = (
      <>
        {merge.stop === 'failed' ? (
          <InlineNote tone="danger" title={t('git.branchUpdate.stopFailed')}>
            {t('git.branchUpdate.stopFailedBody')}
          </InlineNote>
        ) : null}
        {merge.resolver ? (
          <ResolverLine
            resolver={merge.resolver}
            status={stopping ? 'stopping' : merge.stop === 'failed' ? 'unknown' : 'working'}
            onOpenSession={actions.onOpenSession}
          />
        ) : null}
        {merge.stop === 'failed' ? (
          <Actions>
            <Button
              variant="secondary"
              disabled={merge.busy === true}
              onClick={actions.onStopAgent}
            >
              {t('git.branchUpdate.stopAgain')}
            </Button>
            {merge.resolver ? (
              <Button
                variant="secondary"
                onClick={() => actions.onOpenSession(merge.resolver!.sessionId)}
              >
                {t('git.branchUpdate.openSession')}
              </Button>
            ) : null}
          </Actions>
        ) : (
          <Actions
            reason={
              stopping
                ? t('git.branchUpdate.stoppingReason')
                : `${t('git.branchUpdate.continueNeedsAgent')} ${t('git.branchUpdate.onlyYou')}`
            }
          >
            <Button variant="secondary" disabled={waits} onClick={actions.onStopAgent}>
              {t('git.branchUpdate.stopAgent')}
            </Button>
            <Button
              variant={waits ? 'secondary' : 'destructive'}
              disabled={waits}
              onClick={actions.onStopAndAbort}
            >
              {t('git.branchUpdate.stopAndAbort')}
            </Button>
          </Actions>
        )}
      </>
    );
  } else {
    body = (
      <>
        {merge.stoppedByOwner ? (
          <InlineNote tone="info" title={t('git.branchUpdate.agentStoppedByYou')}>
            {t('git.branchUpdate.mergeKept')}
          </InlineNote>
        ) : merge.agentStopped ? (
          <InlineNote tone="attention" title={t('git.branchUpdate.agentStopped')}>
            {merge.agentStopped} {t('git.branchUpdate.mergeKept')}
          </InlineNote>
        ) : null}
        {merge.resolver ? (
          <ResolverLine
            resolver={merge.resolver}
            status={merge.stoppedByOwner || merge.agentStopped ? 'stopped' : 'finished'}
            onOpenSession={actions.onOpenSession}
          />
        ) : null}
        <ReviewChecks merge={merge} actions={actions} />
        <Actions reason={reason}>
          <Lead enabled={reason === undefined && merge.busy !== true} onClick={actions.onContinue}>
            {t('git.branchUpdate.continue')}
          </Lead>
          {resolveWithAgent(false)}
          {abort}
        </Actions>
      </>
    );
  }

  return (
    <>
      <ConflictHeadline conflicts={merge.conflicts} />
      {body}
      {merge.conflicts.length > 0 ? (
        <ConflictFiles conflicts={merge.conflicts} open={files} />
      ) : null}
    </>
  );
}
