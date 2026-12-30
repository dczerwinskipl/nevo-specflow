import { cn } from '@nevo/ui';
import { useUiModules } from '../../../app/ui-modules/UiModulesProvider';
import type {
  SpecificationWorkSectionContext,
  SpecificationWorkSlot,
} from '../extensions/specificationWorkSections';
import {
  hasVisibleWorkSections,
  SpecificationWorkSectionOutlet,
} from './SpecificationWorkSectionOutlet';
import {
  collectSpecificationAttention,
  hasSpecificationAttention,
  SpecificationAttentionOutlet,
} from './SpecificationAttentionOutlet';
import type { SpecificationWorkspaceData } from '../read-model/model';
import { useWorkspaceRuntime } from './WorkspaceContext';
import {
  SpecificationSummarySection,
  SpecificationDescription,
  PreparationSection,
} from './sections';
import {
  MAIN_SECONDARY_HYSTERESIS,
  MAIN_SECONDARY_MIN_WIDTH,
  mainColumnItem,
  mainSecondaryGrid,
  secondaryInline,
  singleColumn,
  useMainSecondaryLayout,
  workspaceSectionDivider,
} from '../../../shared/workspace-section';
import { PendingCloseNotice, SpecificationNow, useSpecificationNowVisible } from '../../tasks';

/** Content width (CSS px) from which the Overview shows Main and Secondary (spec §5.1). */
export const OVERVIEW_TWO_COLUMN_MIN_WIDTH = MAIN_SECONDARY_MIN_WIDTH;
/** Two columns stay down to 1024 px of content width, so a crossing never oscillates. */
export const OVERVIEW_TWO_COLUMN_HYSTERESIS = MAIN_SECONDARY_HYSTERESIS;

/** Main's slots, under NOW: the Sessions, then the Tasks. */
const MAIN_SLOTS = ['resume', 'main'] as const satisfies readonly SpecificationWorkSlot[];
/** Secondary's slots, in reading order: Documents and Documentation, Agent notes, Repository, Details. */
const SECONDARY_SLOTS = [
  'related',
  'context',
  'status',
  'details',
] as const satisfies readonly SpecificationWorkSlot[];

/** The first section of a column starts 12 px under the summary, without a divider. */
const opening = 'pt-3 pb-4';
/** Every later section is divided from the one above it (the shared section divider). */
const following = workspaceSectionDivider;
/** A slot outlet's first section opens its column (its own wrapper carries the divider). */
const opensColumn = '[&>*:first-child]:border-t-0 [&>*:first-child]:pt-3';
/** The description stands closer to the title than a section; Secondary beside it starts level. */
const besideDescription = 'peer-[:not(:empty)]/description:[&>*:first-child]:pt-1';
/**
 * Below a 40rem page the Now block is a flush band whose own edge separates the next section: that
 * section drops its divider and keeps its top padding, and the band adds no space of its own below,
 * so one 16 px gap separates them.
 */
const nowBand = '@max-[40rem]/app-content:pb-0';
const afterNowBand = '@max-[40rem]/app-content:border-t-0';
const outletAfterNowBand = '@max-[40rem]/app-content:[&>*:first-child]:border-t-0';

export interface WorkViewProps {
  readonly specId?: string;
  readonly data: SpecificationWorkspaceData;
  /** An archived Specification: the notice of a Close that is not finished stands in Now's place. */
  readonly archived?: boolean;
  /** The workspace could not be refreshed (F6): NOW disables its state-changing commands. */
  readonly stale?: boolean;
}

/**
 * Specification Overview composition root: the control center of one Specification.
 *
 * Main reads identity → NOW (or the preparation block) → Sessions → Tasks; Secondary reads
 * Documents → Documentation → Agent notes → Repository → Details. From
 * `OVERVIEW_TWO_COLUMN_MIN_WIDTH` of content width (down to 1024 px shrinking) and only while
 * Secondary has a section, they stand side by side: Main fluid, Secondary 320 px, 48 px apart,
 * the identity above both (`useMainSecondaryLayout`). Below it one reading column keeps that order
 * with Secondary last. Requires attention renders only without a workflow's NOW (its items are
 * NOW's rows otherwise, spec §5.4a).
 *
 * The summary, NOW, Requires attention, Main and Secondary stay keyed children of one parent, so a
 * crossing moves them without remounting, and focus is kept. Secondary is not mounted before the
 * first measurement, so an Overview opening wide does not lay it out in one column first; two
 * columns show only once one of its sections renders something.
 */
export function WorkView({ specId, data, archived = false, stale = false }: WorkViewProps) {
  const modules = useUiModules();
  const runtime = useWorkspaceRuntime();
  const id = specId ?? data.id;
  const context: SpecificationWorkSectionContext = { specId: id, data, actions: runtime };
  const hasSecondary = hasVisibleWorkSections(modules, SECONDARY_SLOTS, context);
  const { twoColumns, secondaryReady, setRoot, setSentinel, setSecondary } =
    useMainSecondaryLayout(hasSecondary);
  // No Tasks and no Session to continue: the preparation block explains (and, when the start is
  // offered, opens) the way to Tasks. An archived Specification has nothing to prepare.
  const preparationShown = !archived && data.isEmpty === true && !data.resumeSession;
  const nowShown = useSpecificationNowVisible();
  const nowBlock = nowShown || preparationShown;
  // Without a workflow's Now the preparation block renders, and it owns the start of a Session.
  const preparationRendered = preparationShown && !nowShown;
  // With a workflow's Now, the attention items are its rows (spec §5.4a): no Requires attention.
  const attentionShown = !nowShown && hasSpecificationAttention(modules, context);
  const nowAttention = nowShown ? collectSpecificationAttention(modules, context) : undefined;
  const mainShown = hasVisibleWorkSections(modules, MAIN_SLOTS, context);

  const outlet = (slot: SpecificationWorkSlot) => (
    <SpecificationWorkSectionOutlet
      key={slot}
      slot={slot}
      specId={id}
      data={data}
      modules={modules}
      preparationShown={preparationRendered}
    />
  );

  const overviewInitialOnly =
    data.documents.find((document) => document.id === data.overviewDocumentId)?.contentState ===
    'baseline';
  const summary = (
    <div key="summary" className={cn('pb-3', twoColumns && 'col-span-2')}>
      <SpecificationSummarySection
        title={data.title}
        {...(data.key ? { specificationKey: data.key } : {})}
        isClosed={(data.closedAt ?? data.closing?.closedAt) !== undefined}
        specId={id}
        omitDescription
      />
    </div>
  );
  const description = (
    <div
      key="description"
      data-overview-description=""
      className={cn(
        'peer/description min-w-0 pt-1 pb-1 empty:hidden [&>*:first-child]:mt-0',
        twoColumns && mainColumnItem,
      )}
    >
      <SpecificationDescription
        title={data.title}
        {...(data.intro !== undefined ? { intro: data.intro } : {})}
        {...(data.overviewDocumentId !== undefined
          ? { overviewDocumentId: data.overviewDocumentId }
          : {})}
        specId={id}
        overviewInitialOnly={overviewInitialOnly}
      />
    </div>
  );
  // With a workflow (project Runtime) the Now block opens the work; without one it renders the
  // preparation block in its place.
  const now = nowBlock ? (
    <div
      key="now"
      className={cn(opening, nowShown && nowBand, 'empty:hidden', twoColumns && mainColumnItem)}
    >
      <SpecificationNow
        documents={data.documents.map((document) => ({
          value: document.filename ?? document.id,
          label: document.title,
        }))}
        documentName={(documentId) => {
          const document = data.documents.find((candidate) => candidate.id === documentId);

          return document ? (document.filename ?? document.title) : undefined;
        }}
        progress={data.taskProgress}
        // The Runtime's "Ready to start" group (default grouping id `ready`), as the Tasks list counts it.
        ready={data.taskOverview?.rows.find((row) => row.groupId === 'ready')?.count}
        // Its "In progress" group (default id `in-progress`): the blue part of the Task bar.
        inProgress={data.taskOverview?.rows.find((row) => row.groupId === 'in-progress')?.count}
        stuck={data.taskOverview?.stuck}
        activeWorks={data.activeWorks}
        attention={nowAttention?.items ?? []}
        attentionFailed={(nowAttention?.failures.length ?? 0) > 0}
        recentResults={data.recentResults?.items ?? []}
        stale={stale}
        // Next counts the started Tasks ready to continue too, which the "Ready to start" group does
        // not hold: then the whole list, else that group.
        onOpenReadyTasks={(continuations) =>
          continuations ? runtime.openTasks() : runtime.openTasks({ group: 'ready' })
        }
        fullTaskHref={runtime.fullTaskHref}
        onOpenTask={(taskId, section) => runtime.openTask(taskId, section)}
        onOpenDocument={(documentId) => runtime.openDoc(documentId)}
        onOpenHistory={runtime.openHistory}
        onOpenWorkflow={runtime.openWorkflow}
        onOpenFeedback={runtime.openFeedback}
        {...(runtime.openReviewResult ? { onReviewResult: runtime.openReviewResult } : {})}
        onOpenFindings={(named) => runtime.openFindings(undefined, named)}
        onReviewChanges={runtime.openUncommittedFiles}
        onViewChanges={runtime.openCommitChanges}
        {...(runtime.openNotes ? { onOpenNotes: runtime.openNotes } : {})}
        {...(runtime.noteHref ? { noteHref: runtime.noteHref } : {})}
        fallback={preparationShown ? <PreparationSection startSession={data.startSession} /> : null}
      />
    </div>
  ) : null;
  // An archived Specification has no workflow; what its Close left to finish stands in Now's place.
  const pendingClose = archived ? (
    <div
      key="pending-close"
      className={cn(opening, nowBand, 'empty:hidden', twoColumns && mainColumnItem)}
    >
      <PendingCloseNotice
        specId={id}
        specTitle={data.title}
        sessions={data.sessions}
        {...(data.checkout?.integrationBranch
          ? { integrationBranch: data.checkout.integrationBranch.branch }
          : {})}
        onOpenRepository={runtime.openRepository}
      />
    </div>
  ) : null;
  const attention = attentionShown ? (
    <div
      key="attention"
      className={cn(
        nowBlock ? following : opening,
        nowShown && afterNowBand,
        twoColumns && mainColumnItem,
      )}
    >
      <SpecificationAttentionOutlet specId={id} data={data} />
    </div>
  ) : null;
  // Sessions, then Tasks: one wrapper, so whichever shows first follows NOW's band rule.
  const main = mainShown ? (
    <div
      key="main"
      data-overview-main=""
      className={cn(
        twoColumns && mainColumnItem,
        !nowBlock && !attentionShown && opensColumn,
        nowShown && !attentionShown && outletAfterNowBand,
      )}
    >
      {MAIN_SLOTS.map(outlet)}
    </div>
  ) : null;
  // One Secondary element in both arrangements: a crossing moves it without remounting, and its
  // content decides whether two columns show.
  const secondary = secondaryReady ? (
    <div
      key="secondary"
      ref={setSecondary}
      className={
        twoColumns
          ? cn('col-start-2 row-span-5 row-start-2 min-w-0', opensColumn, besideDescription)
          : secondaryInline
      }
      data-overview-column="secondary"
    >
      {SECONDARY_SLOTS.map(outlet)}
    </div>
  ) : null;

  return (
    <div
      ref={setRoot}
      className="@container/work min-w-0"
      data-overview-columns={twoColumns ? 2 : 1}
    >
      {/* Measured instead of the content, whose height changes with the arrangement. */}
      <div ref={setSentinel} aria-hidden="true" className="h-0" data-overview-sentinel="" />
      {/* The same keyed children in both arrangements; only the boxes change. The last grid row is
        flexible, so Secondary (spanning every row under the summary) never stretches Main's rows:
        Tasks follow NOW directly. */}
      <div
        className={
          twoColumns
            ? cn(mainSecondaryGrid, 'grid-rows-[auto_auto_auto_auto_auto_1fr]')
            : singleColumn
        }
      >
        {summary}
        {description}
        {pendingClose}
        {now}
        {attention}
        {main}
        {secondary}
      </div>
    </div>
  );
}
