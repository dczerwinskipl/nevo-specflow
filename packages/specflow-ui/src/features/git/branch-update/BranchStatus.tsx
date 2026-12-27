import { useContext, useState, type ReactNode } from 'react';
import { Button, InlineNote, Spinner } from '@nevo/ui';
import type { BranchUpdateBlocker } from '@nevo/specflow-contracts/specs';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DisclosureToggle, TextAction } from '../../../shared/actions';
import { gitOperationKey } from '../read-model';
import { MergeInProgress } from './MergeInProgress';
import { Actions, CommitLines, ReadOnly } from './StatusParts';
import { Refused } from './StatusResults';
import type { BranchStatusActions, BranchStatusRemote, BranchStatusView } from './statusView';

/**
 * Why the update is held: one status, its first reason; the others are lines under its text. Each
 * is said in the screen's own words where it has them, else in the Engine's.
 */
export function BlockerLines({
  blockers,
  actions,
  plain = false,
}: {
  readonly blockers: readonly BranchUpdateBlocker[];
  /** The status stands above already: every reason is a line under it. */
  readonly plain?: boolean;
  readonly actions: Pick<
    BranchStatusActions,
    'onViewChanges' | 'onOpenSession' | 'onOpenDocuments' | 'gitOperation'
  >;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-1.5" data-branch-update-blockers="">
      {blockers.map((blocker, index) => (
        <InlineNote
          key={`${blocker.kind}-${String(index)}`}
          tone="attention"
          {...(plain ? { icon: null } : index > 0 ? { icon: null, className: 'pl-5.5' } : {})}
        >
          {blocker.kind === 'uncommitted-changes' ? (
            <>
              {t('git.branchUpdate.blockerUncommitted', { count: blocker.paths?.length ?? 1 })}
              {actions.onViewChanges ? (
                <>
                  {' '}
                  <TextAction onClick={actions.onViewChanges}>
                    {t('git.branchUpdate.openChanges')}
                  </TextAction>
                </>
              ) : null}
            </>
          ) : blocker.kind === 'agent-turn' ? (
            <>
              {t('git.branchUpdate.blockerAgent')}{' '}
              {blocker.holder?.kind === 'external' ? (
                <TextAction
                  onClick={() =>
                    blocker.holder?.kind === 'external'
                      ? actions.onOpenSession(blocker.holder.ownerId)
                      : undefined
                  }
                >
                  {t('git.branchUpdate.openSession')}
                </TextAction>
              ) : null}
            </>
          ) : blocker.kind === 'document-commits-failed' ? (
            <>
              {t('git.branchUpdate.blockerDocumentsFailed', { count: blocker.count ?? 1 })}{' '}
              <TextAction onClick={actions.onOpenDocuments}>
                {t('git.branchUpdate.openDocuments')}
              </TextAction>
            </>
          ) : blocker.kind === 'git-operation-in-progress' ? (
            `${t(gitOperationKey(actions.gitOperation))} · ${t('git.panel.startedInGit')}`
          ) : (
            <span className="grid gap-0.5">
              <span className="font-medium text-content-primary">{blocker.summary}</span>
              <span>{blocker.remedy}</span>
            </span>
          )}
        </InlineNote>
      ))}
    </div>
  );
}

function Counts({ ahead, behind }: { readonly ahead: number; readonly behind: number }) {
  const { t } = useTranslation();

  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-content-secondary">
      <span className="flex items-center gap-1.5">
        <ArrowUp aria-hidden="true" className="size-4 text-content-muted" />
        <span className="text-title-sm font-medium text-content-primary">{ahead}</span>
        {t('git.branchUpdate.aheadWord')}
      </span>
      <span className="flex items-center gap-1.5">
        <ArrowDown aria-hidden="true" className="size-4 text-content-muted" />
        <span className="text-title-sm font-medium text-content-primary">{behind}</span>
        {t('git.branchUpdate.behindWord')}
      </span>
    </p>
  );
}

/** The section's text actions, in one wrapping row. */
const LINKS = 'flex flex-wrap items-center gap-x-5 gap-y-2 text-body-sm';

/** Behind: what is incoming and Advanced, each its own disclosure. */
function BehindDetails({
  view,
  integration,
  actions,
  links,
}: {
  readonly view: Extract<BranchStatusView, { kind: 'behind' }>;
  readonly integration: string;
  readonly actions: BranchStatusActions;
  /** The comparisons, in one group with the incoming commits. */
  readonly links: ReactNode;
}) {
  const readOnly = useContext(ReadOnly);
  const { t } = useTranslation();
  const [incoming, setIncoming] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const blocked = view.blockers.length > 0;

  return (
    <>
      {blocked ? <BlockerLines blockers={view.blockers} actions={actions} /> : null}
      <div className="grid gap-2">
        <div className={LINKS} data-branch-comparisons="">
          {links}
          <DisclosureToggle
            // As high as a line: the hit area alone is taller.
            className="-my-1"
            expanded={incoming}
            onClick={() => {
              if (!incoming) {
                actions.onLoadIncoming();
              }

              setIncoming((open) => !open);
            }}
          >
            {t('git.branchUpdate.viewIncoming')}
          </DisclosureToggle>
        </div>
        {incoming ? (
          actions.incoming === undefined ? (
            <Spinner size="sm" />
          ) : (
            <CommitLines commits={actions.incoming} data-branch-update-incoming="" />
          )
        ) : null}
      </div>
      {view.startPoint && !readOnly ? (
        <div className="grid gap-1.5" data-branch-update-advanced="">
          <div>
            <DisclosureToggle expanded={advanced} onClick={() => setAdvanced((open) => !open)}>
              {t('git.branchUpdate.advanced')}
            </DisclosureToggle>
          </div>
          {advanced ? (
            <div className="grid gap-2 text-body-sm text-content-secondary">
              <p>{t('git.branchUpdate.startPointHint', { integration })}</p>
              <div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={blocked}
                  onClick={actions.onStartPoint}
                >
                  {t('git.branchUpdate.startPointAction')}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * The Branch status section's body (owner concept 2026-12-16, accepted): ahead and behind with
 * Update branch beside them and what they are compared with; while an update is open or has just
 * ended, the update itself follows in the same section, never as a second one.
 */
export function BranchStatus({
  heading,
  view,
  counts,
  integration,
  local = true,
  actions,
  comparisons,
  remote,
  secondary = false,
  readOnly = false,
}: {
  readonly heading?: ReactNode;
  readonly view: BranchStatusView;
  /** Ahead and behind, when a preview read them; absent while an update opened elsewhere runs. */
  readonly counts: { readonly ahead: number; readonly behind: number } | undefined;
  readonly integration: string;
  /** `integration` is a local branch, not one read from the remote. */
  readonly local?: boolean;
  readonly actions: BranchStatusActions;
  /** The comparisons the branch offers now (#428 B4); absent: none. */
  readonly comparisons?: BranchComparisons | undefined;
  readonly remote?: BranchStatusRemote | undefined;
  /** Another action of the screen comes first (Pull and merge): Update branch is not the primary. */
  readonly secondary?: boolean;
  /** Without `spec.update-branch`: the status is shown, every action is replaced by why. */
  readonly readOnly?: boolean;
}) {
  return (
    <ReadOnly.Provider value={readOnly}>
      <BranchStatusBody
        heading={heading}
        view={view}
        counts={counts}
        integration={integration}
        local={local}
        actions={actions}
        comparisons={comparisons}
        remote={remote}
        secondary={secondary}
      />
    </ReadOnly.Provider>
  );
}

/**
 * The branch's comparisons with its integration branch under the comparison line (#428 B4): its
 * own changes when it is ahead, the incoming changes when it is behind. Each opens the Changes
 * viewer on a range pinned when it is chosen.
 */
export interface BranchComparisons {
  readonly onViewBranchChanges?: (() => void) | undefined;
  readonly onViewIncomingChanges?: (() => void) | undefined;
}

/**
 * The section's text with Update branch at the end of the column, centred on the text alone: what a
 * disclosure opens is a row of its own. Where the button would wrap the text, it follows it.
 */
const TEXT_AND_ACTION = 'grid items-center @xl:grid-cols-[minmax(0,1fr)_auto] @xl:gap-x-8';

/** What Git printed, on the edge of its notice's text and as close to it as inside the note. */
function NoticeDetails({ children }: { readonly children: ReactNode }) {
  return <div className="mt-1 min-w-0 pl-5.5 @xl:col-span-full">{children}</div>;
}

function BranchStatusBody({
  heading,
  view,
  counts,
  integration,
  local,
  actions,
  comparisons,
  remote,
  secondary,
}: {
  readonly heading: ReactNode;
  readonly view: BranchStatusView;
  readonly counts: { readonly ahead: number; readonly behind: number } | undefined;
  readonly integration: string;
  readonly local: boolean;
  readonly actions: BranchStatusActions;
  readonly comparisons: BranchComparisons | undefined;
  readonly remote: BranchStatusRemote | undefined;
  readonly secondary: boolean;
}) {
  const { t } = useTranslation();
  const readOnly = useContext(ReadOnly);
  if (view.kind === 'loading') {
    return (
      <>
        {heading}
        <div className="flex items-center gap-2 text-body-sm text-content-secondary">
          <Spinner size="sm" />
          {t('git.branchUpdate.checking')}
        </div>
      </>
    );
  }

  if (view.kind === 'refused') {
    return (
      <div className="grid gap-2">
        {heading}
        <div className="grid min-w-0 gap-3">
          <Refused view={view} integration={integration} />
          {view.reason === 'missing-ref' ? (
            <>
              {remote?.comparison(undefined)}
              {remote?.notices ? (
                <div className="min-w-0">
                  {remote.notices}
                  {remote.noticeDetails ? (
                    <NoticeDetails>{remote.noticeDetails}</NoticeDetails>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    );
  }

  const blocked = view.kind === 'behind' && view.blockers.length > 0;
  const merging = view.kind === 'merge' || view.kind === 'recovery' || view.kind === 'working';
  const line = merging
    ? t('git.branchUpdate.merging', { integration })
    : // The remote's own line says when it was fetched; until it is read, this is its beginning.
      !local
      ? t('git.remote.comparedOnly', { ref: integration })
      : view.kind === 'behind'
        ? `${t('git.branchUpdate.comparedLocalShort', { integration })} · ${t('git.branchUpdate.bothSides', { count: view.bothSides })}`
        : view.kind === 'up-to-date'
          ? `${t('git.branchUpdate.upToDate', { integration })} · ${t('git.branchUpdate.comparedLocalShort', { integration })}`
          : t('git.branchUpdate.comparedLocalShort', { integration });

  // Two separate diffs from the merge base, never one (#428 B4): reads, kept read-only too.
  const links = (
    <>
      {comparisons?.onViewBranchChanges ? (
        <TextAction chevron="navigate" onClick={comparisons.onViewBranchChanges}>
          {t('git.branchUpdate.viewBranchChanges')}
        </TextAction>
      ) : null}
      {comparisons?.onViewIncomingChanges ? (
        <TextAction chevron="navigate" onClick={comparisons.onViewIncomingChanges}>
          {t('git.branchUpdate.viewIncomingChanges')}
        </TextAction>
      ) : null}
    </>
  );

  return (
    <div className="grid gap-2" data-branch-status={view.kind}>
      <div className="grid min-w-0 gap-2">
        <div className="@container min-w-0">
          <div className={TEXT_AND_ACTION}>
            <div className="grid min-w-0 gap-2">
              {heading}
              <div className="grid min-w-0 gap-1">
                {counts ? <Counts ahead={counts.ahead} behind={counts.behind} /> : null}
                {remote && !merging ? (
                  remote.comparison({ name: integration, local })
                ) : (
                  <p className="text-body-sm text-content-secondary">{line}</p>
                )}
                {merging ? null : remote?.notices}
              </div>
            </div>
            {!merging && remote?.noticeDetails ? (
              <NoticeDetails>{remote.noticeDetails}</NoticeDetails>
            ) : null}
            {view.kind === 'behind' && !readOnly ? (
              <Button
                className="mt-3 mb-1 justify-self-start @xl:col-start-2 @xl:row-start-1 @xl:my-0"
                variant={blocked || secondary ? 'secondary' : 'primary'}
                disabled={blocked}
                onClick={actions.onUpdate}
              >
                {t('git.branchUpdate.update')}
              </Button>
            ) : null}
          </div>
        </div>
        {view.kind !== 'behind' && comparisons?.onViewBranchChanges ? (
          <div className={LINKS} data-branch-comparisons="">
            {links}
          </div>
        ) : null}
      </div>
      {readOnly && view.kind === 'behind' ? (
        <p className="text-body-sm text-content-secondary" data-branch-update-read-only="">
          {t('git.branchUpdate.noPermission')}
        </p>
      ) : null}
      {view.kind === 'behind' ? (
        <BehindDetails view={view} integration={integration} actions={actions} links={links} />
      ) : null}
      {view.kind === 'working' ? (
        <p className="flex items-center gap-2 text-body-sm text-content-secondary">
          <Spinner size="sm" />
          {t('git.branchUpdate.updating')}
        </p>
      ) : null}
      {view.kind === 'recovery' ? (
        view.observed ? (
          <>
            <InlineNote
              tone="info"
              title={
                view.observed === 'concluded-outside'
                  ? t('git.branchUpdate.concludedOutsideTitle')
                  : t('git.branchUpdate.abortedOutsideTitle')
              }
            >
              {view.observed === 'concluded-outside'
                ? t('git.branchUpdate.concludedOutsideBody')
                : t('git.branchUpdate.abortedOutsideBody')}
            </InlineNote>
            <Actions>
              <Button onClick={actions.onCheckAgain} disabled={view.checking}>
                {t('git.branchUpdate.checkAgain')}
              </Button>
            </Actions>
          </>
        ) : (
          <>
            <InlineNote tone="attention" title={t('git.branchUpdate.recoveryTitle')}>
              {t('git.branchUpdate.recoveryBody')}
            </InlineNote>
            {view.stillUnresolved && !view.checking ? (
              <p className="text-body-sm text-content-primary" role="status">
                {t('git.branchUpdate.recoveryStill')}
              </p>
            ) : null}
            <Actions reason={t('git.branchUpdate.recoveryAbortReason')}>
              <Button onClick={actions.onCheckAgain} disabled={view.checking}>
                {t('git.branchUpdate.checkAgain')}
              </Button>
              {/* Enabled only once Check again confirms the merge is this update's own (8.2). */}
              <Button variant="secondary" disabled>
                {t('git.branchUpdate.abort')}
              </Button>
            </Actions>
          </>
        )
      ) : null}
      {view.kind === 'merge' ? <MergeInProgress merge={view} actions={actions} /> : null}
    </div>
  );
}
