import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { flushSync } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowDown, Plus, Send, Square, X } from 'lucide-react';
import {
  Alert,
  InlineNote,
  AppContent,
  AppWorkspace,
  Button,
  IconButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  MessageComposer,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkspaceHeader,
  useRegisterPinnedSecondaryTab,
  useSecondaryNavigation,
  useWorkspaceCapabilities,
  useWorkspaceLayout,
  useWorkspacePrimaryScroll,
  useWorkspacePrimarySheet,
  cn,
  useVisualViewportInset,
  type WorkspaceHeaderAction,
} from '@nevo/ui';
import {
  isWritingSessionMode,
  type ConversationEntry,
  type ProviderDescriptor,
} from '@nevo/specflow-contracts/sessions';
import { createSessionFeed, type SessionFeed } from './feed';
import { ReadableText, type ReadableTextHandle } from './MessageText';
import { AnswerMessageActions, RequestMessageActions } from './conversation/MessageActions';
import { ModelEffortPicker } from './ModelEffortPicker';
import {
  createConversationScrollPosition,
  useConversationScroll,
  type ConversationScrollPosition,
} from './conversation/useConversationScroll';
import { ConversationPlaceContext, type ConversationPlace } from './conversation/conversationPlace';
import { ComposerModePicker } from './ComposerPresetPicker';
import {
  modeRunsModel,
  runtimeWorkModeCommand,
  runtimeWorkModes,
  selectedWorkModeId,
} from './workModes';
import { createWorkInspector } from './WorkInspector';
import { StepBriefMessage, createStepBriefStack } from './brief/StepBrief';
import { createWorkspaceFileStack } from './workspaceFiles/WorkspaceFileStack';
import type { WorkspaceFileReference } from './workspaceFiles/fileReferences';
import { AnswerRequest } from './artifacts/answer/AnswerRequest';
import { AnswerSenderProvider, useSendsAnswers } from './artifacts/answer/answerSender';
import { parseAnswerMessage } from './artifacts/answer/answerMessage';
import { revealArtifact } from './artifacts/artifactBlock';
import type { ShownArtifact } from './artifacts/artifactsPanel';
import { useArtifactStepOnSplit } from './artifacts/artifactsStack';
import { ArtifactPreviewProvider, useShowInConversation } from './artifacts/html/previewContext';
import { SessionArtifactsProvider } from './artifacts/sessionArtifacts';
import { SessionContext, sessionContextStack } from './context/SessionContext';
import { SessionContextSourceProvider } from './context/sessionContextValue';
import { useDropNarrowContextOnSplit, useSessionSidePanel } from './context/useSessionSidePanel';
import { useSessionTelemetry } from './context/sessionTelemetryStore';
import { useSessionActions } from './sessionActions/useSessionActions';
import { ArchivedSessionBar } from './sessionActions/ArchivedSessionBar';
import type { SessionCommandView } from './sessionActions/SessionActionDialogs';
import { UnknownTurnNotice } from './reconcile/UnknownTurnNotice';
import { SessionNotFoundView } from './notFound/SessionNotFoundView';
import { SessionNamingStatus } from './naming/SessionNamingStatus';
import { InteractionPrompt } from './InteractionPrompt';
import { SessionReadyEmptyState } from './empty/SessionReadyEmptyState';
import { ViewOnlySessionBar } from './ViewOnlySessionBar';
import { isViewOnlySession } from './viewOnly';
import { PendingConversation } from '../start/handoff/PendingConversation';
import type { StartedSession } from '../start/handoff/startedSession';
import { useStartedSessionFallback } from '../start/handoff/useStartedSessionFallback';
import type {
  ContextFact,
  ContextSpecification,
  LimitsRefreshControl,
  SessionContextViewModel,
  SessionExecutor,
} from './context/sessionContextTypes';

import { WorkBlock } from './WorkBlock';
import { liveActivity } from './workBlockModel';
import { transcriptItems, withAttemptEnds } from './conversation/transcriptItems';
import { TurnOutcomeEvent } from './conversation/TurnOutcomeEvent';
import { AgentIdentity } from './conversation/AgentIdentity';
import { ComposerNotice } from './conversation/ComposerNotice';
import { TaskChangeAnswer } from './conversation/TaskChangeAnswer';
import {
  SessionWorkflowHistoryEntries,
  SessionWorkflowNotices,
} from './conversation/SessionWorkflowNotices';
import { AttemptMessageStatus, UndeliveredAttemptMessages } from './conversation/AttemptMessages';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { GitOperationText } from '../../git/read-model';
import type { ManagedSessionsApi } from './api';
import { newId } from '../../../shared/ids/newId';
import { agentNameParts } from '../../../shared/agents/agentDisplayName';
import { sessionTitleOf } from '../shared/agentStepTitle';
import type {
  ComposerBusyReason,
  SessionWorkflowContext,
  SessionWorkflowNoticeContext,
} from '../extensions/sessionWorkflowNotices';
import {
  useWorkspaceChangesAfterTurn,
  type WorkspaceChangesSource,
} from './conversation/useWorkspaceChangesAfterTurn';
import { productIcons } from '../../../shared/product-icons';

function browserStorage() {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** The tone of a SpecFlow notice of each severity. */
const noticeTones = { error: 'danger', warning: 'attention', info: 'info' } as const;

const renderAnswer = (message: string) => {
  const answer = parseAnswerMessage(message);

  return answer ? <AnswerRequest answer={answer} /> : message;
};

/**
 * One conversation entry, rendered per its semantic role (full-session.md "Conversation").
 * V10 rule: do not prefix every entry with a repeated "Ty"/"Asystent" speaker label — the kind
 * stays available to assistive tech (`sr-only`) but visual role comes from alignment/surface/
 * typography/Markdown instead of a visible caption on every row.
 */
function EntryRow({
  entry,
  api,
  sessionId,
  growing = false,
  onGrow,
  onOpenWorkspaceFile,
}: {
  /**
   * A request, an answer, a Commentary or a SpecFlow notice: `transcriptItems` turns briefs, tool
   * Work and Turn outcomes into items of their own.
   */
  entry: ConversationEntry;
  api: ManagedSessionsApi;
  sessionId: string;
  /** Its Turn still runs, so the agent may be writing it. */
  growing?: boolean;
  /** Forwarded to every `ReadableText` below — see its own doc comment in `MessageText.tsx`. */
  onGrow: () => void;
  onOpenWorkspaceFile?: (reference: WorkspaceFileReference) => void;
}) {
  const { t } = useTranslation();
  const kindLabel = t(`managedSession.entry.${entry.kind}`);
  const srLabel = <span className="sr-only">{kindLabel}</span>;
  const textRef = useRef<ReadableTextHandle>(null);
  const handleCopy = () => textRef.current?.copy() ?? Promise.resolve(false);

  if (entry.kind === 'request') {
    const answered = !!parseAnswerMessage(entry.text.text);

    return (
      <article data-entry-id={entry.id} className="group/message relative grid min-w-0 justify-end">
        {srLabel}
        {/* `bg-surface-primary` — a brand-derived token (a quiet tint of the brand per theme, see
            Nevo UI `themes.ts` `brandDerivations`) rather than the brand's full-saturation
            `--color-action-primary`, which reads as a loud button fill rather than a quiet "this
            one is mine" message surface. A neutral `bg-surface-subtle` would give the user's own
            messages no visual identity distinct from the rest of the conversation. */}
        {/* No row of its own under the bubble: its actions are a hover toolbar or a long-press
            menu (`RequestMessageActions`). */}
        <RequestMessageActions onCopy={handleCopy}>
          <div className="max-w-content-standard rounded-composite bg-surface-primary px-4 py-3">
            <ReadableText
              ref={textRef}
              api={api}
              sessionId={sessionId}
              value={entry.text}
              // The owner's own words render like the agent's (headings, lists, code), a code
              // block or table scrolling inside the bubble.
              markdown
              // What the person answered in a proposal shows as they saw it there.
              {...(answered ? { render: renderAnswer } : {})}
              onGrow={onGrow}
            />
          </div>
        </RequestMessageActions>
        {/* A message to the agent's attempt says its state; what it means is its tooltip. */}
        {entry.delivery ? (
          <div className="mt-1 grid justify-items-end">
            <AttemptMessageStatus
              state="delivered"
              help={t('managedSession.attemptMessage.help.delivered')}
            />
          </div>
        ) : null}
      </article>
    );
  }

  if (entry.kind === 'answer') {
    return (
      <article data-entry-id={entry.id} className="grid min-w-0 gap-1">
        {srLabel}
        <ReadableText
          ref={textRef}
          api={api}
          sessionId={sessionId}
          value={entry.text}
          markdown
          diagrams
          artifacts
          growing={growing}
          onGrow={onGrow}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
        />
        {/* Always visible, in flow: the answer is the one message followed by its actions. */}
        <AnswerMessageActions onCopy={handleCopy} />
      </article>
    );
  }

  if (entry.kind === 'commentary' && entry.notice) {
    // SpecFlow's own words (a relayed provider error, a process it stopped, a recovery), never the
    // agent's: a notice with its severity's icon and tone, labelled as from SpecFlow, so it does
    // not read as the agent talking. Short by construction, so the preview is the text.
    const severity = entry.notice.severity;

    return (
      <article data-entry-id={entry.id} className="grid min-w-0 gap-1">
        <InlineNote tone={noticeTones[severity]}>
          <span className="sr-only">{t(`managedSession.notice.${severity}`)} </span>
          <span className="font-semibold text-content-primary">
            {t('managedSession.notice.source')}
          </span>{' '}
          {entry.text.text}
          {entry.text.complete ? '' : '…'}
        </InlineNote>
      </article>
    );
  }

  // The agent's Commentary (the first line of a work stage), the progress-commentary level of the
  // shared typography (interaction-model.md "Visual conventions"): plain secondary prose, no icon,
  // no container; quieter than the final answer (primary), louder than its tool row (muted).
  return (
    <article data-entry-id={entry.id} className="grid min-w-0 gap-1 text-content-secondary">
      {srLabel}
      <ReadableText api={api} sessionId={sessionId} value={entry.text} onGrow={onGrow} />
    </article>
  );
}

/**
 * Primary's conversation body — messages, "jump to latest", pending interaction and the Composer
 * (including its toolbar additions: attachments, intent/operation-policy, Model+effort, Send).
 * A component of its own, not inlined into `ManagedSession`, for exactly one load-bearing reason:
 * `useWorkspacePrimaryScroll()` only resolves `AppWorkspace`'s ambient scroll element for a
 * descendant actually rendered *inside* `AppWorkspace` — `ManagedSession` itself renders
 * `<AppWorkspace>`, so it is `AppWorkspace`'s React-tree *ancestor*, never its descendant, and a
 * hook called in `ManagedSession`'s own body would always read the context's default (`null`),
 * regardless of the real ambient element `AppWorkspace` holds internally (confirmed live: without
 * this split, `useWorkspacePrimaryScroll()` returns `null` even in stacked/mobile layout, where an
 * ambient scroll element genuinely exists — `data-session-scroller` never appears in the DOM and
 * the composer's reserved bottom padding stays `0`). `ManagedSession` keeps everything the header
 * (a `header` prop it evaluates itself, also outside `AppWorkspace`'s subtree) needs; this
 * component owns everything that needs to live inside `AppWorkspace.Primary`'s own children.
 */
function ManagedSessionConversation({
  api,
  sessionId,
  feed,
  scrollPosition,
  navigation,
  workStack,
  briefStack,
  fileStack,
  provider,
  selectedModelId,
  selectedEffort,
  started,
  unarchive,
  composerFocusRequested,
  onComposerFocused,
  reviewChanges,
  workspaceChanges,
  workflowSpecification,
}: {
  /** The Specification of a Session made for a workflow step (`ManagedSession`'s own prop). */
  workflowSpecification?: WorkflowSpecification;
  /** Opens the Session's Specification's workspace changes, when there are any to show. */
  reviewChanges?: () => void;
  /** How many files the Specification's workspace has uncommitted now, when the Runtime reports it. */
  workspaceChanges?: number;
  /** The Unarchive command (shared with the header menu), pressed from the archived bar. */
  unarchive: SessionCommandView & { run: () => void };
  /** Focus the Composer editor once it is back (a Restore succeeded). */
  composerFocusRequested: boolean;
  onComposerFocused: () => void;
  api: ManagedSessionsApi;
  sessionId: string;
  feed: SessionFeed;
  /** Where the reader is in the conversation; kept here, across remounts of this view. */
  scrollPosition: ConversationScrollPosition;
  navigation: ReturnType<typeof useSecondaryNavigation>;
  workStack: ReturnType<typeof createWorkInspector>;
  briefStack: ReturnType<typeof createStepBriefStack>;
  fileStack: ReturnType<typeof createWorkspaceFileStack>;
  provider: ProviderDescriptor | undefined;
  selectedModelId: string | undefined;
  selectedEffort: string | undefined;
  /** What the Session was started with here, while there is no snapshot to read it from. */
  started: StartedSession | undefined;
}) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(feed.subscribe, feed.getSnapshot, feed.getSnapshot);
  // The layout `AppWorkspace` actually resolved (`useWorkspaceLayout`), NOT the shell's
  // `supportsSplit` hint: with `split="dynamic"` a runtime Secondary splits from 730px while
  // `supportsSplit` switches at 840px, and reading the hint here left 730-839 with a split workspace
  // but a stacked-behaving conversation (no scroll owner, a `fixed` composer painting over the
  // Secondary). `localScroll` decides who owns scrolling and how the composer is positioned;
  // `isSplit` the density/Enter behaviour of the narrower stacked presentation.
  const { supportsSplit } = useWorkspaceCapabilities();
  useArtifactStepOnSplit();
  const workspaceLayout = useWorkspaceLayout();
  const isSplit = workspaceLayout.mode === 'split';
  const localScroll = workspaceLayout.primaryScrollOwner === 'local';
  // Scroll ownership (secondary-navigation.md "Reaching Primary's
  // ambient scroll element, and the bottom safe area"): on the split/desktop layout `AppWorkspace`
  // gives Primary no scroll affordance of its own, so this component keeps owning a local scroll
  // container exactly as it always has (`localScrollNode`); on the stacked/mobile layout
  // (`scroll="workspace"`, migrated from `scroll="content"` in `ManagedSession` below) the real
  // scroll owner is `AppWorkspace`'s own page-level `ScrollArea` viewport, reached through
  // `useWorkspacePrimaryScroll()` — there is no local container to render there at all. `scroller`
  // is the one place both are unified into a single element every other effect below reads.
  const ambientScrollElement = useWorkspacePrimaryScroll();
  // The real material box (`.mobile-workspace-surface`) the fixed Composer's reserved space must
  // become part of — a different element from `ambientScrollElement`/`scroller` below (that one is
  // the outer scroll viewport). See `useWorkspacePrimarySheet`'s own doc comment. Only meaningful
  // on stacked/mobile, same as `ambientScrollElement`: split/desktop's `sticky` Composer already
  // reserves its own space in normal flow and needs no padding reservation anywhere.
  const ambientSheetElement = useWorkspacePrimarySheet();
  const [localScrollNode, setLocalScrollNode] = useState<HTMLDivElement | null>(null);
  const [scrolledFromTop, setScrolledFromTop] = useState(false);
  const scroller = localScroll ? localScrollNode : ambientScrollElement;
  // The one owner of the scroll position (following the latest message vs reading above it, and
  // every `scrollTop` write): see `useConversationScroll`. The feed only receives its settled
  // "away" verdict, for the "Jump to latest" pill and for keeping the window the reader is reading;
  // no position decision reads that verdict back. It also observes the entries' own container, which
  // can grow without any commit here (a message's image loading late).
  const [entriesNode, setEntriesNode] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!localScroll || !localScrollNode) {
      setScrolledFromTop(false);

      return undefined;
    }

    const updateTopEdge = () => {
      const hasTopOverflow =
        localScrollNode.scrollHeight > localScrollNode.clientHeight + 0.5 &&
        localScrollNode.scrollTop > 0.5;
      setScrolledFromTop((prev) => (prev === hasTopOverflow ? prev : hasTopOverflow));
    };

    updateTopEdge();
    localScrollNode.addEventListener('scroll', updateTopEdge, { passive: true });
    const observer = new ResizeObserver(updateTopEdge);
    observer.observe(localScrollNode);
    if (entriesNode) {
      observer.observe(entriesNode);
    }

    return () => {
      localScrollNode.removeEventListener('scroll', updateTopEdge);
      observer.disconnect();
    };
  }, [entriesNode, localScroll, localScrollNode]);
  const conversationScroll = useConversationScroll(scrollPosition, scroller, entriesNode, (away) =>
    feed.setAway(away),
  );
  const { layoutChanged, composerEdited } = conversationScroll;
  // The Composer must stay pinned to the viewport bottom at all times — ONLY the conversation
  // scrolls underneath it, never the Composer itself (`position: sticky` everywhere regresses into
  // "the Composer is just another block in the page flow, only visible once scrolled all the way
  // down" on the real composed route).
  // Split/desktop: `position: sticky` as the local scroll container's own last flow child — this
  // component owns that single-level container, so sticky reserves its own space correctly and
  // stays correctly bounded to Primary's own column (confirmed live). Stacked/mobile:
  // `position: fixed` instead — `MobileRuntimeSurfaceRegion` interposes clipping wrappers between
  // here and the real scroll viewport for the rounded sheet surface and slide transition, and
  // `sticky` needs to resolve relative to the TRUE scrolling ancestor to stay pinned; `fixed` is
  // unconditionally anchored to the viewport regardless of any ancestor's stacking context, so it
  // is the only mechanism `scroll="workspace"`'s own multi-layer composition can rely on
  // unconditionally. Either way the Composer's rendered height varies (auto-growing textarea,
  // responsive toolbar, the "jump to latest" pill and the pending-interaction card appearing/
  // disappearing), so it is measured rather than given a fixed value, mirroring the
  // ref+ResizeObserver measurement `WorkspaceHeader`'s own `useNarrowHeader` uses for a similar
  // "respond to a real rendered size" need.
  //
  // A callback ref (not `useRef` + a `[]`-dependency effect) owns attachment: the overlay only
  // exists in the DOM once `snapshot` is loaded (it sits in the `!snapshot ? ... : (...)` branch
  // below), which is typically still `undefined` on the very first render/layout-effect pass. A
  // one-shot effect would find `composerOverlay.current` null then, observe nothing, and never
  // run again once the overlay actually mounts. The callback ref instead fires exactly when the
  // node mounts/unmounts, however late that is, so the observer always attaches.
  const [composerOverlayNode, setComposerOverlayNode] = useState<HTMLDivElement | null>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  // Marks whichever element is the current scroll owner so existing geometry-based Storybook
  // regression checks (`data-session-scroller`) keep working whether it is this component's own
  // local container (split/desktop) or the ambient one `AppWorkspace` owns (stacked/mobile) — the
  // mobile case has no JSX of its own to attach a static attribute to.
  useEffect(() => {
    const node = scroller;
    if (!node) {
      return undefined;
    }

    node.dataset.sessionScroller = 'true';

    return () => {
      delete node.dataset.sessionScroller;
    };
  }, [scroller]);
  // Before the effect below: a commit may both empty the Composer and add the sent message.
  const shownDraft = useRef(state.draft);
  useLayoutEffect(() => {
    if (shownDraft.current !== state.draft) {
      shownDraft.current = state.draft;
      composerEdited();
    }
  }, [composerEdited, state.draft]);
  // Every commit that changes what the conversation renders (entries, a sent message, the live Turn,
  // the older-history spinner or its failure above the entries) re-applies the scroll position in that
  // same commit, before paint: following stays pinned to the bottom, reading keeps its entry.
  useLayoutEffect(() => {
    layoutChanged();
  }, [layoutChanged, state.snapshot, state.outgoing, state.historyBusy, state.historyError]);
  // Scroll-triggered auto-loading of older history, instead of a manual "Load older messages"
  // button: `maybeLoadOlder` (declared below, a hoisted function declaration) is called both from
  // the scroll listener below (interactive scroll) and from this effect, which re-checks after
  // every entries/busy/error change — so a page that was just prepended and still leaves the
  // scroller at/near the top keeps loading until `history.hasOlder` is false, and a short
  // conversation that never overflows (so the user has no scrollbar to drive) still gets its older
  // history pulled in once mounted. Runs after the position effect above (same commit, later in
  // declaration order), so it reads the scroll position that effect just applied.
  useLayoutEffect(() => {
    const node = scroller;
    if (node) {
      maybeLoadOlder(node);
    }
    // `maybeLoadOlder` is a hoisted function declaration (defined below, deliberately so it is
    // also reachable from this effect) that closes over the same `state.snapshot`/`historyBusy`/
    // `historyError` already listed: it has a new identity every render but no behavior beyond
    // what those listed values already determine, so adding it here would only make the effect
    // re-run on every unrelated render instead of just these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    scroller,
    state.snapshot?.entries,
    state.snapshot?.history.hasOlder,
    state.historyBusy,
    state.historyError,
  ]);
  // Native `scroll` listener, not a JSX `onScroll` prop: on mobile `scroller` is `AppWorkspace`'s
  // own ambient element, not one this component renders itself.
  useEffect(() => {
    const node = scroller;
    if (!node) {
      return undefined;
    }

    const handleScroll = () => maybeLoadOlder(node);
    node.addEventListener('scroll', handleScroll, { passive: true });

    return () => node.removeEventListener('scroll', handleScroll);
    // Same closure note as the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scroller, state.snapshot?.history.hasOlder, state.historyBusy, state.historyError]);
  useLayoutEffect(() => {
    const node = composerOverlayNode;
    if (!node) {
      return undefined;
    }

    const update = () => {
      const height = node.getBoundingClientRect().height;
      setComposerHeight(height);
      // Only the stacked/mobile `position: fixed` composer needs this: it reserves no space of
      // its own, unlike the split/desktop `position: sticky` one, which already reserves its own
      // space in the scroll content's normal flow and needs no padding at all. Applied as real
      // padding on `ambientSheetElement` (the actual bordered/rounded material box,
      // `.mobile-workspace-surface` — see `useWorkspacePrimarySheet`'s own doc comment), not on
      // `scroller` (an ANCESTOR of that box — the outer scroll viewport): padding on the ancestor
      // only extends how far the viewport can scroll, it is not part of the sheet's own box and
      // does not inherit its background/border/rounding, which is exactly why the Composer used to
      // need a copied/color-matched background instead of genuinely sharing the one real surface
      // (the sheet's own `getBoundingClientRect().bottom` would otherwise stop short of the
      // true viewport bottom by exactly the Composer's height). The sheet is a
      // descendant of `scroller` with no hard pixel height anywhere in that chain (only
      // `min-height`), so growing the sheet's own box still grows `scroller.scrollHeight` by the
      // same amount — the scrollable-range reservation this previously relied on `scroller`'s own
      // padding for is unaffected, just now backed by the sheet's real layout size. Applied
      // imperatively, right here, instead of waiting for the `composerHeight` state write above to
      // reach render on some *later* commit, so the very first measurement after the overlay
      // mounts (and any later one where its height changes, e.g. the interaction card appearing)
      // reserves the new space before the scroll position is re-applied from `scrollHeight`.
      if (!localScroll && ambientSheetElement) {
        ambientSheetElement.style.paddingBottom = height ? `${height}px` : '';
      }

      if (!localScroll && scroller) {
        scroller.style.paddingBottom = '';
      }

      layoutChanged();
    };

    update();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(update);
    observer.observe(node);

    return () => observer.disconnect();
  }, [ambientSheetElement, composerOverlayNode, layoutChanged, localScroll, scroller]);
  // An older page keeps the reader's place by itself: while reading, the position policy keeps the
  // entry being read where it is as the page lands above it.
  function older() {
    void feed.older();
  }

  // "Near the top": not literally scrollTop === 0, a threshold reached
  // shortly before it so the next page is ready before the user hits the physical edge.
  const NEAR_TOP_PX = 200;
  function maybeLoadOlder(node: HTMLElement) {
    if (!state.snapshot?.history.hasOlder || state.historyBusy || state.historyError) {
      return;
    }

    if (node.scrollTop < NEAR_TOP_PX) {
      older();
    }
  }

  const snapshot = state.snapshot;
  const questionViewport = useVisualViewportInset(
    !localScroll && snapshot?.interaction?.kind === 'question',
  );
  // The work-mode picker lists the provider's own `providerModes` (the Runtime is the source of
  // truth), usable ones only plus the Session's current mode. Shown: an explicit pick, else the
  // Session's current provider mode (what the next Turn inherits), else the catalogue default. A
  // pick — or a shown default that differs from what the Session would inherit — is sent as
  // `mode` + `providerModeId`.
  const currentModeId = snapshot?.session.providerModeId;
  const workModes = useMemo(
    () => runtimeWorkModes(provider, currentModeId, selectedModelId),
    [provider, currentModeId, selectedModelId],
  );
  const workModeId = selectedWorkModeId(
    workModes,
    [state.workModeOverride?.providerModeId, snapshot?.session.providerModeId],
    provider?.defaultModeId,
  );
  const selectedWorkMode = workModeId
    ? provider?.providerModes?.find((item) => item.modeId === workModeId)?.mode
    : undefined;
  const requestedNextMode =
    state.workModeOverride?.mode ?? selectedWorkMode ?? snapshot?.session.mode;
  const nextTurnWrites = requestedNextMode !== undefined && isWritingSessionMode(requestedNextMode);
  const readOnlyModeId =
    !!snapshot &&
    nextTurnWrites &&
    !snapshot.activeTurn &&
    !snapshot.session.agentAttempt?.open &&
    !snapshot.session.archivedAt &&
    !state.pending &&
    snapshot.session.capabilities.manage &&
    snapshot.checkoutWriteLock?.active === true &&
    snapshot.checkoutWriteLock.readOnlyFallback
      ? provider?.providerModes?.find(
          (mode) =>
            mode.mode === 'read-only' && mode.readiness === 'ready' && mode.authorized !== false,
        )?.modeId
      : undefined;
  const checkoutReadOnlyFallback = readOnlyModeId !== undefined;
  const effectiveWorkModeId = readOnlyModeId ?? workModeId;
  const workModeDefault =
    effectiveWorkModeId && effectiveWorkModeId !== snapshot?.session.providerModeId
      ? runtimeWorkModeCommand(provider, effectiveWorkModeId)
      : undefined;
  // Mirrors the Send button's own disabled condition so MessageComposer's Enter-to-submit path
  // (which bypasses the button's `disabled` attribute entirely) cannot start a Turn the capability
  // gate, an empty draft, or an in-flight command would otherwise block.
  // A work mode that does not run the selected model (the Session's saved pair, or a pick the
  // catalogue changed under): said above the Composer, and not sent, since the Runtime refuses it.
  const workModeModelIds = provider?.providerModes?.find(
    (mode) => mode.modeId === effectiveWorkModeId,
  )?.modelIds;
  const pairUnsupported = !modeRunsModel(provider, effectiveWorkModeId, selectedModelId);
  // The Session of an open agent attempt: a message belongs to that attempt (its agent, model and
  // work mode), read by the agent at its next step while it works, or continuing the attempt.
  const agentAttempt = snapshot?.session.agentAttempt?.open
    ? snapshot.session.agentAttempt
    : undefined;
  const agentName =
    snapshot?.session.providerTitle ?? provider?.title ?? snapshot?.session.providerId ?? '';
  const agentWorking = !!agentAttempt && !!snapshot?.activeTurn;
  const taskChanges = snapshot?.session.agentAttempt?.taskChanges;
  // The workflow step notice says the stopped attempt cannot be resumed now: no new message
  // continues it (typing stays possible; a kept request is still retried).
  const attemptBlocked =
    !!agentAttempt && !snapshot?.activeTurn && !state.pending ? state.attemptBlocked : undefined;
  // The workflow step notice says the attempt waits for the owner's answer: an ordinary message.
  const answerExpected = !!agentAttempt && !snapshot?.activeTurn && state.answerExpected;
  const free =
    !state.commandBusy &&
    // The workflow step notice's Resume agent is being sent: the Composer waits for it.
    !state.attemptHeld &&
    attemptBlocked === undefined;
  /** The Session takes a new message, whatever it says. */
  const takesMessage =
    !!snapshot &&
    free &&
    !state.pending &&
    (agentAttempt
      ? !!snapshot.session.capabilities.message
      : snapshot.session.capabilities.start && !pairUnsupported);
  const canSend = (!!snapshot && free && !!state.pending) || (takesMessage && !!state.draft.trim());
  // The composer shows one adaptive Send/Stop action, not two simultaneous
  // buttons: Stop only while a Turn is actually running and cancellable, Send/Retry otherwise.
  // While the attempt's agent works, a typed message turns it into Send (as in Claude Code);
  // an empty Composer keeps Stop.
  // Cancel is refused for a Turn whose outcome is unknown: it is settled by the reconcile notice.
  const unknownTurn = snapshot?.activeTurn?.state === 'unknown';
  const messageWhileWorking = agentWorking && !state.pending && !!state.draft.trim();
  const canCancel =
    !!snapshot?.session.capabilities.cancel &&
    !!snapshot?.activeTurn &&
    !unknownTurn &&
    !messageWhileWorking;
  const archived = !!snapshot?.session.archivedAt;
  const viewOnly = isViewOnlySession(snapshot, !!state.pending);
  const watchCheckoutLock =
    !!snapshot && nextTurnWrites && !snapshot.activeTurn && !agentAttempt && !archived && !viewOnly;
  useEffect(() => {
    if (!watchCheckoutLock) {
      return;
    }

    const refresh = () => {
      if (document.visibilityState !== 'hidden') {
        feed.refreshCheckoutLock();
      }
    };

    const timer = window.setInterval(refresh, 4000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [feed, watchCheckoutLock]);
  // The workflow step the Session was made for: what its workflow says above the Composer and at
  // the end of the Turns that finished its attempts, contributed by the workflow's owner.
  const agentStep = snapshot?.session.agentStep;
  const composerBusyReason: ComposerBusyReason | undefined = state.commandBusy
    ? 'sending'
    : state.pending
      ? 'pending-message'
      : state.pendingUnreadable
        ? 'pending-unreadable'
        : unknownTurn
          ? 'unknown-turn'
          : undefined;
  const workflowNotice: SessionWorkflowNoticeContext | undefined =
    snapshot && workflowSpecification && agentStep && !archived
      ? {
          sessionId,
          specId: workflowSpecification.specId,
          collection: workflowSpecification.collection,
          step: {
            stepId: agentStep.stepId,
            title: agentStep.stepTitle,
            attempt: agentStep.attempt,
            ...(agentStep.taskId !== undefined ? { taskId: agentStep.taskId } : {}),
          },
          attempts: snapshot.session.stepAttempts ?? [],
          refreshAttempts: feed.refreshAttempts,
          ...(snapshot.session.agentAttempt && taskChanges?.length
            ? {
                taskChanges: {
                  attemptId: snapshot.session.agentAttempt.attemptId,
                  changes: taskChanges,
                  canAnswer: !!snapshot.session.capabilities.taskChange,
                },
              }
            : {}),
          ...(snapshot.activeTurn ? { runningTurnId: snapshot.activeTurn.turnId } : {}),
          messageContinuesAttempt:
            !!agentAttempt &&
            !snapshot.activeTurn &&
            !state.pending &&
            !!snapshot.session.capabilities.message,
          composerBusy: composerBusyReason !== undefined,
          ...(composerBusyReason ? { composerBusyReason } : {}),
          canManage: snapshot.session.capabilities.manage,
          holdComposer: () => feed.holdAttempt(),
          blockComposer: feed.blockAttempt,
          expectAnswer: feed.expectAnswer,
          ...(state.sendRefusal ? { messageRefusal: state.sendRefusal } : {}),
          dismissMessageRefusal: feed.dismissSendRefusal,
          openWorkspaceFile: (path: string) => openWorkspaceFile({ path }),
        }
      : undefined;
  // After a Restore the Composer comes back with the `session` change; focus follows it there.
  const editorRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (composerFocusRequested && !archived && editorRef.current) {
      editorRef.current.focus();
      onComposerFocused();
    }
  }, [composerFocusRequested, archived, onComposerFocused]);
  const { resizeAround } = conversationScroll;
  const canWrite = !!snapshot && !archived && !viewOnly;
  const conversationPlace = useMemo<ConversationPlace>(
    () => ({
      scroller,
      resizeAround,
      write: canWrite
        ? (text) => {
            const { draft } = feed.getSnapshot();
            feed.setDraft(draft.trim() ? `${draft.trimEnd()}\n\n${text}` : text);
            editorRef.current?.focus({ preventScroll: true });
          }
        : undefined,
    }),
    [scroller, resizeAround, canWrite, feed],
  );
  // A Send in flight (not a Stop or another command): the Composer says so at once.
  const sending = state.commandBusy && !!state.pending && !canCancel;
  // Each sent message shows where its copy will: among the messages waiting for a working agent, or
  // at the end of the conversation, also when it makes a stopped agent continue (the brief and this
  // message come before the messages that waited).
  const sentWaiting = snapshot?.session.agentAttempt
    ? state.outgoing.filter((message) => message.queued)
    : [];
  const sentToSession = state.outgoing.filter((message) => !sentWaiting.includes(message));
  const isEmpty = !snapshot?.entries.length && !state.outgoing.length;
  // The same action in every state; only what it does is named: with the attempt's agent stopped,
  // a message continues the attempt. An agent that waits for an answer just gets a message.
  const sendActionLabelKey = canCancel
    ? 'managedSession.cancel'
    : state.pending
      ? 'managedSession.retrySend'
      : agentAttempt && !snapshot?.activeTurn && !answerExpected
        ? 'managedSession.continueAttempt'
        : 'managedSession.send';
  const handleComposerSubmit = () => {
    if (!canSend) {
      return;
    }

    // Attachments stay in the composer: nothing transports them (session-composer-design.md §1
    // documents the upload contract as a known gap), so clearing the chips on Send would imply they
    // were delivered. They remain visible, with `managedSession.attach.note` under them, until the
    // user removes them.
    const { detached } = state;
    // Rendered at once: what follows needs the message in the conversation and the Composer, which
    // a retry finds locked, back in use.
    const sent = flushSync(() => feed.send(workModeDefault));
    // Who writes goes back to the end: that is where the message and its answer come.
    conversationScroll.followLatest();
    feed.setAway(false);
    if (isSplit) {
      // The pressed button is gone while the message is being sent.
      editorRef.current?.focus({ preventScroll: true });
    }

    if (detached) {
      // The end is not loaded; once the message is there, it is read with it.
      void sent.then(() => feed.latest());
    }
  };

  useSendsAnswers({
    sending:
      !snapshot || archived || viewOnly
        ? undefined
        : snapshot.activeTurn && !unknownTurn && !agentAttempt
          ? 'working'
          : takesMessage && !state.pendingUnreadable
            ? 'ready'
            : 'blocked',
    agent: agentName,
    answers: state.answers,
    send: async (message) => {
      const { detached } = state;
      const outcome = await feed.send(workModeDefault, message);
      // A refusal is said above the Composer, and the person stays at the proposal.
      if (outcome === 'sent') {
        if (!supportsSplit) {
          // On a phone the panel's screens lie over the conversation.
          await navigation.close();
        }

        conversationScroll.followLatest();
        feed.setAway(false);
        if (detached) {
          feed.latest();
        }
      }

      return outcome;
    },
  });

  // A Work block opens its Turn's Work history. From the split width (`supportsSplit`, 840px) it
  // is the Turn's own root tab (`openTab` with the Turn as instance), the very tab Context's "Work
  // history" row opens for the same Turn. Below it the Session uses the mobile scheme whatever the
  // resolved layout is (a runtime Secondary already splits from 730px, but there are no root tabs
  // yet): one visible surface, Back follows the path, the single runtime flow Back closes (`open`),
  // so the same Turn opened twice is one flow, never two tabs (workspace-dynamic-split.md).
  const openWork = (turnId: string, workIds: readonly string[] = []) => {
    // A work row opens the Turn's Work history at that stage: expanded and scrolled to.
    workStack.focusWork(turnId, workIds);
    const params = { sessionId, turnId };
    void (supportsSplit
      ? navigation.openTab(workStack, params)
      : navigation.open(workStack, params));
  };

  // What the agent received opens like a Work: a tab from the split width, a flow below it.
  const openBrief = (entry: ConversationEntry) => {
    if (entry.origin?.kind !== 'specflow-step-brief') {
      return;
    }

    const params = { sessionId, entryId: entry.id, origin: entry.origin, text: entry.text };
    void (supportsSplit
      ? navigation.openTab(briefStack, params)
      : navigation.open(briefStack, params));
  };

  const openWorkspaceFile = (reference: WorkspaceFileReference) => {
    const params = { sessionId, ...reference };
    fileStack.selectLine(params);
    void (supportsSplit
      ? navigation.openTab(fileStack, params)
      : navigation.open(fileStack, params));
  };

  // Composer toolbar's "+" entry (full-session.md "Composer"). Attachments are local-only React
  // state: session-composer-design.md §1 documents the upload contract as a known gap, so nothing
  // here is actually sent anywhere — they stay in the composer after Send and the chips carry the
  // "local mock" note (`managedSession.attach.note`), so the UI never implies delivery.
  const [attachments, setAttachments] = useState<{ id: string; name: string; size: number }[]>([]);
  // Two hidden inputs, not one: "+" opens a menu offering "Add file"/"Add image"
  // rather than jumping straight to a native file/image picker — `accept="image/*"` on the image
  // input is itself part of that distinction (a generic file input would let through anything).
  const fileAttachmentInputRef = useRef<HTMLInputElement>(null);
  const imageAttachmentInputRef = useRef<HTMLInputElement>(null);
  const handleAttachmentsSelected = (
    files: FileList | null,
    inputRef: typeof fileAttachmentInputRef,
  ) => {
    if (!files || files.length === 0) {
      return;
    }

    setAttachments((current) => [
      ...current,
      ...Array.from(files).map((file) => ({
        id: newId(),
        name: file.name,
        size: file.size,
      })),
    ]);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const removeAttachment = (id: string) =>
    setAttachments((current) => current.filter((attachment) => attachment.id !== id));

  return (
    <AppContent className="flex h-full min-h-0 w-full flex-col">
      {!snapshot ? (
        <PendingConversation
          started={started}
          connection={state.connection}
          onRetry={() => feed.connect()}
        />
      ) : (
        <>
          {snapshot.session.readiness === 'authenticationRequired' && (
            <Alert tone="attention" title={t('managedSession.authenticationRequired')}>
              <p>{t('managedSession.authenticationHelp')}</p>
              <Button disabled={state.commandBusy} onClick={() => void feed.recheckProvider()}>
                {t('managedSession.recheckAuthentication')}
              </Button>
            </Alert>
          )}
          {/* `conversationBody`'s message list is identical on both layouts; only what *wraps*
                  it, and the Composer's own `sticky`/`fixed` positioning inside it, differ
                  (secondary-navigation.md "Reaching Primary's ambient scroll element" — see the
                  Composer wrapper's own comment below): split/desktop owns a single local scroll
                  container (`localScrollNode`) this all renders inside; stacked/mobile has no
                  local container at all — `AppWorkspace`'s own ambient page scroll (`scroller`,
                  from `useWorkspacePrimaryScroll()`) owns it instead. */}
          {(() => {
            const conversationBody = (
              <ConversationPlaceContext.Provider value={conversationPlace}>
                <div
                  ref={setEntriesNode}
                  className={cn(
                    // `flex-1` always fills the free height above the Composer, so a short
                    // conversation keeps the split layout's `sticky` Composer at the bottom
                    // instead of right after the last message (sticky only pins once content
                    // overflows; stacked/mobile's `fixed` Composer is pinned regardless).
                    // One column never wider than the reading width: no entry's content can widen it.
                    'mx-auto grid w-full max-w-content-standard flex-1 grid-cols-[minmax(0,1fr)] gap-4 px-5 py-5',
                    // Empty: the ready empty state centres in that height; otherwise messages
                    // stack from the top instead of stretching their rows across it.
                    isEmpty ? 'grid-rows-[1fr]' : 'content-start',
                  )}
                  // What is brought into view here stays above the Composer (`scroll-margin-bottom`).
                  // Not the scroller's `scroll-padding`: the sticky Composer is inside it, so typing
                  // in it would scroll the conversation.
                  style={{ '--session-composer-height': `${composerHeight}px` } as CSSProperties}
                >
                  {/* Auto-loads on scroll near the top instead of a manual button
                          (`maybeLoadOlder`); this is just its busy indicator. */}
                  {state.historyBusy && (
                    <p role="status" className="flex items-center justify-center gap-2 py-1">
                      <Spinner size="sm" />
                      <span className="text-body-sm text-content-muted">
                        {t('managedSession.loadingOlder')}
                      </span>
                    </p>
                  )}
                  {state.historyError && (
                    <Alert tone="attention" title={t('managedSession.historyFailed')}>
                      <Button size="sm" onClick={older}>
                        {t('common.retry')}
                      </Button>
                    </Alert>
                  )}
                  {isEmpty && (
                    <SessionReadyEmptyState
                      providerId={snapshot.session.providerId}
                      providerTitle={
                        snapshot.session.providerTitle ??
                        provider?.title ??
                        snapshot.session.providerId
                      }
                      viewOnly={viewOnly}
                    />
                  )}
                  {withAttemptEnds(
                    transcriptItems(snapshot.entries, {
                      activeTurn: snapshot.activeTurn,
                      currentActivity: snapshot.currentActivity,
                      hasOlder: snapshot.history.hasOlder,
                    }),
                    workflowNotice ? (snapshot.session.stepAttempts ?? []) : [],
                    snapshot.entries,
                  ).map((item) => {
                    switch (item.type) {
                      case 'attempt-end':
                        // What the workflow says of an ended step attempt, flat at the end of the
                        // Turn that finished it (`sessionWorkflowNotices`' history entries).
                        return workflowNotice ? (
                          <SessionWorkflowHistoryEntries
                            key={item.id}
                            {...workflowNotice}
                            attemptId={item.attemptId}
                          />
                        ) : null;
                      case 'task-change-answer':
                        return (
                          <TaskChangeAnswer
                            key={item.entry.id}
                            messageId={item.entry.id}
                            state={item.answer}
                          />
                        );
                      case 'brief':
                        return (
                          <article
                            key={item.entry.id}
                            data-entry-id={item.entry.id}
                            data-entry-origin={item.origin.kind}
                            className="grid min-w-0"
                          >
                            <span className="sr-only">{t('managedSession.entry.request')}</span>
                            <StepBriefMessage
                              origin={item.origin}
                              text={item.entry.text}
                              onOpen={() => openBrief(item.entry)}
                            />
                          </article>
                        );
                      case 'agent':
                        return (
                          <AgentIdentity
                            key={item.id}
                            agent={{
                              provider: snapshot.session.providerId,
                              providerTitle: snapshot.session.providerTitle ?? provider?.title,
                              model: snapshot.session.modelId,
                              modelTitle: snapshot.session.modelTitle,
                              effort: snapshot.session.effort,
                            }}
                          />
                        );
                      case 'stage':
                        // One work stage: its Commentary and, right under it, its tool row — one
                        // visually related group (tighter than the conversation's own rhythm).
                        return (
                          <div key={item.id} data-work-stage="" className="grid min-w-0 gap-2">
                            {item.commentary.map((entry) => (
                              <EntryRow
                                key={entry.id}
                                entry={entry}
                                api={api}
                                sessionId={sessionId}
                                onGrow={layoutChanged}
                                onOpenWorkspaceFile={openWorkspaceFile}
                              />
                            ))}
                            {item.block && (
                              <WorkBlock
                                block={item.block}
                                onInspect={() => openWork(item.turnId, item.block?.workIds)}
                              />
                            )}
                          </div>
                        );
                      case 'outcome':
                        return (
                          <TurnOutcomeEvent
                            key={item.id}
                            item={item}
                            onReviewChanges={reviewChanges}
                            workspaceChanges={workspaceChanges}
                            provider={
                              agentNameParts({
                                provider: snapshot.session.providerId,
                                providerTitle: snapshot.session.providerTitle ?? provider?.title,
                              }).provider
                            }
                          />
                        );
                      default:
                        return (
                          <EntryRow
                            key={item.entry.id}
                            entry={item.entry}
                            api={api}
                            sessionId={sessionId}
                            growing={item.entry.turnId === snapshot.activeTurn?.turnId}
                            onGrow={layoutChanged}
                            onOpenWorkspaceFile={openWorkspaceFile}
                          />
                        );
                    }
                  })}
                  {sentToSession.map(({ entry }) => (
                    <EntryRow
                      key={entry.id}
                      entry={entry}
                      api={api}
                      sessionId={sessionId}
                      onGrow={layoutChanged}
                    />
                  ))}
                  {snapshot.session.agentAttempt ? (
                    <UndeliveredAttemptMessages
                      attempt={snapshot.session.agentAttempt}
                      outgoing={sentWaiting}
                      delivered={new Set(snapshot.entries.map((entry) => entry.id))}
                      working={!!snapshot.activeTurn}
                      agent={
                        snapshot.session.providerTitle ??
                        provider?.title ??
                        snapshot.session.providerId
                      }
                    />
                  ) : null}
                </div>
                {/* "Jump to latest": a genuinely independent floating control — deliberately a
                    SIBLING of `composerOverlayNode` below, never a flow child inside it, so its
                    own appear/disappear never changes the composer's measured height (which
                    re-applies the scroll position). Positioned just above the composer: `sticky`
                    on split/desktop (bounded to this component's own local scroll container, like
                    the overlay) and `fixed` on stacked/mobile (anchored to the true viewport, like
                    the overlay), each offset by the overlay's live-measured `composerHeight` plus a
                    small gap. */}
                {(state.hasNew || state.away || state.detached) && (
                  <div
                    className={cn(
                      'z-20',
                      localScroll
                        ? 'sticky self-center'
                        : // Only the arrow takes a press, not the row it stands in.
                          'pointer-events-none fixed inset-x-0 flex justify-center px-4 *:pointer-events-auto',
                    )}
                    style={{ bottom: `calc(${composerHeight}px + 0.5rem)` }}
                  >
                    {/* A small round down arrow just above the Composer (owner, 2026-11-26: the
                        labelled pill covered several lines of the transcript); its words are its
                        accessible name and tooltip. The secondary variant's own background is
                        translucent, meant for a control on an already-opaque surface;
                        `workspace-floating-pill` (Nevo UI `materials.css`) gives it the clear
                        material the mobile floating-navigation buttons use, and the variant keeps
                        its own border and raised depth. */}
                    <IconButton
                      aria-label={t('managedSession.latest')}
                      title={t('managedSession.latest')}
                      icon={ArrowDown}
                      size="md"
                      variant="secondary"
                      className="workspace-floating-pill rounded-full"
                      data-return-to-latest=""
                      onClick={() => {
                        conversationScroll.followLatest();
                        void feed.latest();
                      }}
                    />
                  </div>
                )}
                <div
                  ref={setComposerOverlayNode}
                  data-composer-overlay="true"
                  // Split/desktop: a normal flow child of the single local scroll container above
                  // (`position: sticky` reserves its own space there and needs no
                  // height cap — the container it is inside is already bounded by the workspace
                  // layout). Stacked/mobile: `position: fixed` instead (`sticky` must sit
                  // relative to the TRUE scrolling ancestor to stay pinned, and this screen's real
                  // composed route does not reliably provide one; `fixed` is
                  // unconditionally pinned to the viewport regardless of any ancestor's stacking
                  // context, which is the actual "only the composer stays put, nothing else
                  // scrolls" requirement). `fixed` reserves no space of its own, so the ambient
                  // scroller's `padding-bottom` is measured and applied imperatively below
                  // (`composerOverlayNode`'s own `ResizeObserver`), and the overlay is capped to
                  // the space actually available below the (possibly still visible) collapsing
                  // header via the same CSS custom properties that header already measures itself
                  // (`AppWorkspace.css`) — not a separately computed height relationship of this
                  // component's own.
                  //
                  // Stacked/mobile only: `bottom: var(--workspace-overlay-bottom, …)` would float
                  // the *entire* overlay (including the zone its own background should fill) up
                  // off the true viewport/safe-area edge, the same treatment the top floating-nav
                  // pill intentionally uses; unlike that pill, the Composer is meant to read as a
                  // solid bar docked to the edge (mockup's own `.composerwrap`), not a floating
                  // card with transparent margin around it. It now pins to the real `bottom: 0`
                  // with no background of its own at all (deliberately — see the `useLayoutEffect`
                  // above that sets `ambientSheetElement.style.paddingBottom`): the one real
                  // material box (`.mobile-workspace-surface`) now extends its own box all the way
                  // to the true bottom, so the Composer sits transparently on top of that single
                  // real surface rather than painting a second, copied one of its own — the two
                  // would otherwise be color-matched separately (an illusion that a structural DOM
                  // check reveals as two boxes), so there genuinely is only one. Split/desktop pins
                  // the same way (`bottom: 0`, the edge clearance moved into its padding), without an
                  // opaque full-width backing bar so the transcript remains visible around the
                  // floating Composer and its notices (`bg-surface-raised shadow-lg`).
                  className={cn(
                    'z-10 flex flex-col items-center gap-2 px-4 pt-3 sm:px-5',
                    localScroll
                      ? 'pointer-events-none sticky bottom-0'
                      : 'scrollbar-subtle fixed inset-x-0 bottom-0 z-20 overflow-y-auto',
                  )}
                  style={
                    localScroll
                      ? {
                          paddingBottom: 'calc(1.25rem + var(--workspace-overlay-bottom, 0.75rem))',
                        }
                      : {
                          // The same breathing room `pb-4` gave before, now stacked on top of the
                          // safe-area clearance instead of replacing it — see the className comment
                          // above for why this moved from a `bottom` offset to `padding-bottom`.
                          bottom: questionViewport?.inset,
                          paddingBottom: questionViewport
                            ? 0
                            : 'calc(1rem + var(--workspace-overlay-bottom, 0.75rem))',
                          paddingTop: questionViewport ? 0 : undefined,
                          maxHeight:
                            questionViewport?.height ??
                            'calc(var(--mobile-workspace-viewport-height, 100dvh) - ' +
                              'var(--mobile-workspace-header-height, 3.5rem) - 1rem)',
                        }
                  }
                >
                  {/* Narrower than the conversation on the split layout (spanning the full 1100px
                      reading column would look like a form field, not a chat input). The stacked layout keeps its own width. */}
                  <div
                    className={cn(
                      'grid w-full gap-3',
                      localScroll && 'pointer-events-auto',
                      isSplit ? 'max-w-content-narrow' : 'max-w-content-standard',
                    )}
                  >
                    {snapshot.interaction?.kind === 'permission' && (
                      <ComposerNotice className="rounded-control">
                        <InteractionPrompt
                          key={snapshot.interaction.interactionId}
                          interaction={snapshot.interaction}
                          busy={state.commandBusy || !snapshot.session.capabilities.manage}
                          draft={feed.interactionDraft(snapshot.interaction.interactionId)}
                          onDraftChange={(next) =>
                            feed.setInteractionDraft(snapshot.interaction!.interactionId, next)
                          }
                          sendError={state.respondError ?? false}
                          onRespond={(response) =>
                            void feed.respond(snapshot.interaction!.interactionId, response)
                          }
                        />
                      </ComposerNotice>
                    )}
                    {unknownTurn && (
                      <ComposerNotice>
                        <UnknownTurnNotice
                          feed={feed}
                          canManage={snapshot.session.capabilities.manage}
                          reconcile={
                            state.reconcile?.turnId === snapshot.activeTurn?.turnId
                              ? state.reconcile
                              : undefined
                          }
                        />
                      </ComposerNotice>
                    )}
                    {/* The workflow step the Session was made for: what its workflow offers here
                        (continue the step), contributed by the workflow's owner. */}
                    {workflowNotice ? <SessionWorkflowNotices {...workflowNotice} /> : null}
                    {state.pendingUnreadable ? (
                      <ComposerNotice>
                        <Alert tone="attention" title={t('managedSession.savedRequestUnreadable')}>
                          <p>{t('managedSession.savedRequestUnreadableBody')}</p>
                          <Button size="sm" onClick={() => feed.discardPending()}>
                            {t('managedSession.discardSavedRequest')}
                          </Button>
                        </Alert>
                      </ComposerNotice>
                    ) : state.pending && !state.sending ? (
                      <ComposerNotice>
                        {/* Outcome unknown: Retry (the Send button) confirms the same request; the
                            check re-reads the Session and either confirms it or frees the draft.
                            Shown whenever `pending` is retained and idle, even if another action
                            such as `recheckProvider` cleared `commandError`. */}
                        <Alert
                          tone="attention"
                          title={t(
                            // The draft beside it is another message.
                            parseAnswerMessage(state.pending.message)
                              ? 'managedSession.artifacts.answer.unconfirmedNotice'
                              : 'managedSession.sendFailure.unconfirmed',
                          )}
                        >
                          <p>
                            {t(
                              parseAnswerMessage(state.pending.message)
                                ? 'managedSession.artifacts.answer.unconfirmedCheckBody'
                                : 'managedSession.unconfirmedCheckBody',
                            )}
                          </p>
                          <p>{t('managedSession.unconfirmedDiscardWarning')}</p>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              disabled={state.commandBusy}
                              onClick={() => void feed.checkUnconfirmed()}
                            >
                              {t('managedSession.unconfirmedCheck')}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={state.commandBusy}
                              onClick={() => feed.discardPending()}
                            >
                              {t('managedSession.discardSavedRequest')}
                            </Button>
                          </div>
                        </Alert>
                      </ComposerNotice>
                    ) : (
                      state.commandError &&
                      // The unknown outcome alert above already says it (its single owner), and so
                      // does the step notice that says why the agent cannot continue.
                      !(unknownTurn && state.sendFailure === 'agent-outcome-unknown') &&
                      !(state.sendRefusal && attemptBlocked !== undefined) && (
                        <ComposerNotice>
                          {state.sendFailure ? (
                            <Alert
                              tone="attention"
                              title={t(
                                sendFailureKey(
                                  state.sendFailure === 'SESSION_RECOVERY_REQUIRED' && !unknownTurn
                                    ? 'SESSION_RECOVERY_REQUIRED_SESSION'
                                    : state.sendFailure,
                                ),
                              )}
                            />
                          ) : (
                            <Alert tone="attention" title={t('managedSession.commandFailed')} />
                          )}
                        </ComposerNotice>
                      )
                    )}
                    {/* Archived in another view: said here until the `session` change brings the
                        archived bar (full-session.md "Session actions"). */}
                    <div>
                      <div role="status">
                        {!agentAttempt && !archived && !viewOnly ? (
                          snapshot.activeTurn ? (
                            snapshot.activeTurn.mode === 'read-only' &&
                            snapshot.session.mode === 'workspace-write' ? (
                              <ComposerNotice className="mb-3 px-4 py-3">
                                <InlineNote tone="info">
                                  {t('managedSession.checkoutWriteLock.activeTurnReadOnly')}
                                </InlineNote>
                              </ComposerNotice>
                            ) : null
                          ) : nextTurnWrites && snapshot.checkoutWriteLock?.gitOperation ? (
                            <ComposerNotice className="mb-3 px-4 py-3">
                              <InlineNote
                                tone={
                                  snapshot.checkoutWriteLock.readOnlyFallback ? 'info' : 'attention'
                                }
                                title={
                                  <GitOperationText
                                    specId={workflowSpecification?.specId}
                                    operation={snapshot.checkoutWriteLock.gitOperation}
                                  />
                                }
                              >
                                {snapshot.checkoutWriteLock.readOnlyFallback
                                  ? t('managedSession.checkoutWriteLock.gitOperationReadOnly')
                                  : t('managedSession.checkoutWriteLock.gitOperationNoReadOnly')}
                              </InlineNote>
                            </ComposerNotice>
                          ) : nextTurnWrites && snapshot.checkoutWriteLock?.active ? (
                            <ComposerNotice className="mb-3 px-4 py-3">
                              <InlineNote
                                tone={
                                  snapshot.checkoutWriteLock.readOnlyFallback ? 'info' : 'attention'
                                }
                              >
                                {snapshot.checkoutWriteLock.readOnlyFallback
                                  ? t('managedSession.checkoutWriteLock.readOnly')
                                  : t('managedSession.checkoutWriteLock.noReadOnly')}
                              </InlineNote>
                            </ComposerNotice>
                          ) : null
                        ) : null}
                        {pairUnsupported &&
                        !agentAttempt &&
                        !state.pending &&
                        !archived &&
                        !viewOnly ? (
                          <ComposerNotice className="mb-3 px-4 py-3">
                            <InlineNote tone="attention">
                              {t('managedSession.modeModelUnsupported', {
                                mode:
                                  workModes.find((mode) => mode.id === workModeId)?.title ??
                                  workModeId,
                                model:
                                  provider?.models.find(
                                    (model) => model.modelId === selectedModelId,
                                  )?.title ?? selectedModelId,
                              })}
                            </InlineNote>
                          </ComposerNotice>
                        ) : null}
                        {state.archivedRefusal && !archived ? (
                          <ComposerNotice className="mb-3 px-4 py-3">
                            <InlineNote tone="info">
                              {t('managedSession.sessionActions.archivedElsewhere')}
                            </InlineNote>
                          </ComposerNotice>
                        ) : null}
                      </div>
                      {archived ? (
                        <ArchivedSessionBar
                          canManage={snapshot.session.capabilities.manage}
                          unarchive={unarchive}
                        />
                      ) : viewOnly ? (
                        <ViewOnlySessionBar />
                      ) : snapshot.interaction?.kind === 'question' ? (
                        <InteractionPrompt
                          key={snapshot.interaction.interactionId}
                          interaction={snapshot.interaction}
                          busy={state.commandBusy || !snapshot.session.capabilities.manage}
                          draft={feed.interactionDraft(snapshot.interaction.interactionId)}
                          onDraftChange={(next) =>
                            feed.setInteractionDraft(snapshot.interaction!.interactionId, next)
                          }
                          sendError={state.respondError ?? false}
                          onRespond={(response) =>
                            void feed.respond(snapshot.interaction!.interactionId, response)
                          }
                        />
                      ) : (
                        <div className="grid gap-3">
                          {/* Attachments/previews sit above the message text (session-composer-
                            design.md §6 visual order), demo-only chips — see `handleComposerSubmit`
                            and `managedSession.attach.note`. */}
                          {attachments.length > 0 && (
                            <div className="grid gap-1.5">
                              <div
                                aria-label={t('managedSession.attach.list')}
                                className="flex flex-wrap gap-2"
                              >
                                {attachments.map((attachment) => (
                                  <span
                                    key={attachment.id}
                                    className="inline-flex max-w-full items-center gap-1.5 rounded-control border border-border-subtle bg-surface-subtle px-2 py-1 text-body-sm"
                                  >
                                    <span className="truncate">{attachment.name}</span>
                                    <IconButton
                                      aria-label={t('managedSession.attach.remove', {
                                        name: attachment.name,
                                      })}
                                      icon={X}
                                      size="xs"
                                      variant="ghost"
                                      onClick={() => removeAttachment(attachment.id)}
                                    />
                                  </span>
                                ))}
                              </div>
                              <p role="note" className="text-body-sm text-content-muted">
                                {t('managedSession.attach.note')}
                              </p>
                            </div>
                          )}
                          {/* Visually hidden, not removed: the `<textarea>` still needs an accessible
                        name (the composer's own placeholder/icon already make its
                        purpose obvious to a sighted user, so a visible label is redundant
                        chrome). */}
                          <label htmlFor="managed-message" className="sr-only">
                            {t('managedSession.message')}
                          </label>
                          <MessageComposer
                            // `shadow-lg`: the subtle elevation of this docked bar over the conversation.
                            //
                            // The DS `standalone` surface (`bg-surface-raised`) is opaque on purpose:
                            // the conversation scrolls underneath the docked Composer and must never
                            // show through it (not the translucent `workspace-floating-pill`).
                            className="shadow-lg"
                            // Platform-specific Enter handling. Desktop
                            // keeps the DS default (`'submit'`): a physical keyboard reliably reports
                            // `shiftKey`, so Shift+Enter already inserts a newline there
                            // (`resolveMessageComposerKeyAction`) and plain Enter sends. A mobile virtual
                            // keyboard has no physical Shift key to combine with Enter at all, so under
                            // the default behavior its only "Enter" input was swallowed into Send —
                            // never a newline, with no way to invoke the `shiftKey` branch to begin with.
                            // `'newline'` makes every Enter (shifted or not) insert a newline instead,
                            // making Send explicit-button-only, which is what a touch composer needs.
                            // Reuses the resolved layout (`isSplit`) — already this component's one "is this the
                            // stacked/mobile layout" signal (the composer's own fixed-vs-sticky
                            // positioning above, and the compact Model/effort and composer-mode pickers
                            // below, all branch on it) — rather than a `pointer: coarse` media query:
                            // this codebase's only existing coarse-pointer checks
                            // (`treeRowActionClassName`, `ItemTabs`) are Tailwind `pointer-coarse:`/
                            // `pointer-fine:` CSS variants for hover-affordance visibility, never a
                            // JS-level behavioral branch, so introducing one here just for this prop
                            // would be a second, inconsistent "is this mobile" signal for the exact same
                            // composer this file already branches by the resolved layout throughout.
                            enterKeyBehavior={isSplit ? 'submit' : 'newline'}
                            onSubmit={handleComposerSubmit}
                            presentation="standalone"
                          >
                            <MessageComposer.Editor
                              ref={editorRef}
                              id="managed-message"
                              minRows={1}
                              // Says who reads it; `content-muted` (not the fainter DS placeholder
                              // tone) so it reads on the dark Composer surface.
                              // Not "Add an instruction" while the outcome is unknown: nothing can be
                              // sent to the agent then (the notice above says to check it first).
                              placeholder={
                                attemptBlocked ??
                                (snapshot.interaction
                                  ? t('managedSession.composerPlaceholderInteraction')
                                  : t(
                                      agentWorking && !unknownTurn
                                        ? 'managedSession.composerPlaceholderWorking'
                                        : answerExpected
                                          ? 'managedSession.composerPlaceholderAnswer'
                                          : 'managedSession.composerPlaceholder',
                                      { agent: agentName },
                                    ))
                              }
                              className="placeholder:text-content-muted"
                              value={state.draft}
                              onChange={(event) => feed.setDraft(event.target.value)}
                              disabled={
                                // The next message can be written while one is being sent, unless
                                // an agent interaction awaits an explicit answer above.
                                Boolean(snapshot.interaction) ||
                                (!!state.pending && !state.sending) ||
                                snapshot.session.readiness === 'unavailable'
                              }
                            />
                            <MessageComposer.Toolbar>
                              {/* Visual order per full-session.md "Composer": "+", intent/preset,
                                conditional operation policy, then the trailing Model+effort/Send
                                cluster (`ml-auto` keeps that cluster right-aligned, as it already
                                was). */}
                              {/* One row, never wrapped (at 375px a wrap would put Model above the
                            work mode). Both groups may shrink; the two text
                            pickers truncate instead. */}
                              <div className="flex min-w-0 items-center gap-1">
                                <input
                                  ref={fileAttachmentInputRef}
                                  hidden
                                  multiple
                                  type="file"
                                  onChange={(event) =>
                                    handleAttachmentsSelected(
                                      event.target.files,
                                      fileAttachmentInputRef,
                                    )
                                  }
                                />
                                <input
                                  ref={imageAttachmentInputRef}
                                  accept="image/*"
                                  hidden
                                  multiple
                                  type="file"
                                  onChange={(event) =>
                                    handleAttachmentsSelected(
                                      event.target.files,
                                      imageAttachmentInputRef,
                                    )
                                  }
                                />
                                {/* Opens a menu ("Dodaj plik"/"Dodaj obraz"), not a native picker
                              directly: the mockup's own "+" affordance is itself a menu trigger
                              (desktop.html's `c3-plus`/`data-cmp="attach"`), and a
                              bare `IconButton` here — not also wrapped in `Tooltip`/
                              `TooltipTrigger`, see `ComposerModePicker`'s doc comment — avoids
                              the same nested-`asChild` tap bug. */}
                                <Menu>
                                  <MenuTrigger asChild>
                                    <IconButton
                                      aria-label={t('managedSession.attach.action')}
                                      icon={Plus}
                                      size="sm"
                                      title={t('managedSession.attach.action')}
                                      variant="ghost"
                                    />
                                  </MenuTrigger>
                                  <MenuContent
                                    align="start"
                                    aria-label={t('managedSession.attach.action')}
                                  >
                                    <MenuItem
                                      leadingIcon="upload"
                                      onSelect={() => fileAttachmentInputRef.current?.click()}
                                    >
                                      {t('managedSession.attach.addFile')}
                                    </MenuItem>
                                    <MenuItem
                                      leadingIcon="image"
                                      onSelect={() => imageAttachmentInputRef.current?.click()}
                                    >
                                      {t('managedSession.attach.addImage')}
                                    </MenuItem>
                                  </MenuContent>
                                </Menu>
                                <ComposerModePicker
                                  options={workModes}
                                  value={effectiveWorkModeId}
                                  onChange={(modeId) =>
                                    void feed.setWorkMode(runtimeWorkModeCommand(provider, modeId))
                                  }
                                  disabled={state.commandBusy || !!state.pending || archived}
                                  effectiveLabel={
                                    checkoutReadOnlyFallback
                                      ? t('managedSession.intent.readOnlyTemporary')
                                      : undefined
                                  }
                                  temporarilyLocked={checkoutReadOnlyFallback}
                                  compact={!isSplit}
                                />
                              </div>
                              {/* Side by side, Model/effort keeps its full text (capped by its own
                            max-width) and the work mode truncates first. On a phone both give way,
                            so a long model name never pushes the work mode out. */}
                              <div
                                className={cn(
                                  'ml-auto flex items-center justify-end gap-2',
                                  isSplit ? 'shrink-0' : 'min-w-0',
                                )}
                              >
                                <ModelEffortPicker
                                  provider={provider}
                                  value={
                                    selectedModelId
                                      ? { modelId: selectedModelId, effort: selectedEffort }
                                      : undefined
                                  }
                                  onChange={(modelId, effort) => feed.setModel(modelId, effort)}
                                  // The attempt's agent keeps its own model and effort.
                                  disabled={state.commandBusy || !!state.pending || !!agentAttempt}
                                  modelIds={workModeModelIds}
                                  compact={!isSplit}
                                />
                                {sending ? (
                                  // Shown at once, whatever the Runtime takes to answer: the
                                  // next one can be written, and waits for this one to be accepted.
                                  <span className="inline-flex size-control-height-compact items-center justify-center">
                                    <Spinner size="sm" label={t('managedSession.sending')} />
                                  </span>
                                ) : (
                                  <TooltipProvider delayDuration={400}>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <IconButton
                                          aria-label={t(sendActionLabelKey)}
                                          disabled={canCancel ? state.commandBusy : !canSend}
                                          icon={canCancel ? Square : Send}
                                          size="sm"
                                          type={canCancel ? 'button' : 'submit'}
                                          // Stop interrupts the agent's work: the semantic `destructive`
                                          // action with a filled stop glyph (an outline square read as
                                          // an icon that failed to load). Bold `primary` only while Send
                                          // is actually actionable: the disabled `opacity-50` treatment
                                          // alone reads too close to "primary" at full saturation, so a
                                          // disabled Send falls back to the muted `secondary`.
                                          className={canCancel ? '[&_svg]:fill-current' : undefined}
                                          variant={
                                            canCancel
                                              ? 'destructive'
                                              : canSend
                                                ? 'primary'
                                                : 'secondary'
                                          }
                                          onClick={canCancel ? () => void feed.cancel() : undefined}
                                        />
                                      </TooltipTrigger>
                                      <TooltipContent>{t(sendActionLabelKey)}</TooltipContent>
                                    </Tooltip>
                                  </TooltipProvider>
                                )}
                              </div>
                            </MessageComposer.Toolbar>
                          </MessageComposer>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </ConversationPlaceContext.Provider>
            );

            return localScroll ? (
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div
                  aria-hidden="true"
                  data-scroll-edge-top={scrolledFromTop ? 'true' : undefined}
                  className={cn(
                    'pointer-events-none absolute inset-x-0 top-0 z-10 h-5 bg-linear-to-b from-scroll-edge-indicator to-transparent opacity-0 transition-opacity motion-reduce:transition-none',
                    scrolledFromTop && 'opacity-100',
                  )}
                />
                <div
                  ref={setLocalScrollNode}
                  // A native scroller (the feed measures and pins it itself), styled like the DS
                  // `ScrollArea` instead of the platform's default scrollbar.
                  className="scrollbar-subtle flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
                >
                  {conversationBody}
                </div>
              </div>
            ) : (
              conversationBody
            );
          })()}
        </>
      )}
    </AppContent>
  );
}

/** The Runtime refusals of a Send the Composer explains in its own words; others are `refused`. */
const explainedSendFailures = [
  'unconfirmed',
  'too-long',
  'TURN_CONFLICT',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_AUTH_REQUIRED',
  'MODEL_UNSUPPORTED',
  'CAPABILITY_UNSUPPORTED',
  'SESSION_RECOVERY_REQUIRED',
  // The Session (not a Turn above) needs recovery: nothing above to check.
  'SESSION_RECOVERY_REQUIRED_SESSION',
  'mode-model-unsupported',
  'checkout-write-locked-no-readonly',
  'agent-attempt-closed',
  'agent-attempt-refused',
  // The Turn's outcome turned unknown before the Send reached it: check the outcome first.
  'agent-outcome-unknown',
] as const;

function sendFailureKey(failure: string) {
  const known = (explainedSendFailures as readonly string[]).includes(failure)
    ? (failure as (typeof explainedSendFailures)[number])
    : 'refused';

  return `managedSession.sendFailure.${known}` as const;
}

/** The Specification a Session belongs to, as its association reads it. */
interface WorkflowSpecification {
  readonly specId: string;
  readonly collection: 'current' | 'archive';
}

/** A Session the route passes no Context for: no Specification and no note. */
const standaloneContext: SessionContextViewModel = { scope: { kind: 'standalone' } };

export function ManagedSession({
  sessionId,
  owner,
  api,
  sessionContext = standaloneContext,
  onOpenSpecification,
  onOpenDocuments,
  onOpenDocumentation,
  onSessionDeleted,
  onSessionChanged,
  onGoToSpecifications,
  onReviewChanges,
  workspaceChanges,
  workflowSpecification,
  namingPending = false,
  revealed,
}: {
  /** The artifact whose answer the Session is opened at (the link of the artifact's own window). */
  revealed?: Pick<ShownArtifact, 'artifactId' | 'version'> | undefined;
  /**
   * The Specification the Session belongs to (the route reads its association). A Session made for
   * one of its workflow steps (`session.agentStep`) shows that step's notices above the Composer
   * (`sessionWorkflowNotices`, contributed by the workflow's owner). Absent: none.
   */
  workflowSpecification?: WorkflowSpecification;
  /**
   * This view deleted the Session (full-session.md "Session actions"); the route composition leaves
   * it (replace navigation, toast, focus). `ManagedSession` itself stays router-agnostic.
   */
  onSessionDeleted?: () => void;
  /** This view renamed, archived or unarchived the Session: the route refreshes lists showing it. */
  onSessionChanged?: () => void;
  /**
   * The deleted/unknown Session view's way on (full-session.md "Session actions"): the
   * Specifications list.
   */
  onGoToSpecifications?: () => void;
  sessionId: string;
  owner: string;
  /**
   * The agent is still naming a Session started without an own name (full-session.md "Starting a
   * Session"): the header shows the provisional title with a "Nadawanie nazwy…" status until the
   * name arrives.
   */
  namingPending?: boolean;
  api: ManagedSessionsApi;
  /**
   * Context Secondary content (full-session.md "Context"): the route maps the Session's
   * association read onto it (`associationContext`). Without one the Session shows as standalone,
   * with what this screen derives itself (executor, Work history). An `executor`/`workHistory` fact
   * it carries wins over the derived one.
   */
  sessionContext?: SessionContextViewModel;
  /**
   * Opens the Specification this session belongs to (`SessionContext`'s own Specification row —
   * see its doc comment). `ManagedSession` stays router-agnostic itself (mounted unrouted by its
   * own Storybook stories); the real route composition (`routes.tsx`'s `ManagedSessionRoute`) is
   * responsible for wiring this to the real `/specs/$specId` navigation. Omitted (or
   * `sessionContext.specification` absent): the row simply doesn't render, on either layout.
   */
  onOpenSpecification?: (specification: ContextSpecification) => void;
  /**
   * Opens that Specification's Documents with this Session as the way back (the route composition
   * wires it, like `onOpenSpecification`). Omitted: no Documents row.
   */
  onOpenDocuments?: (specification: ContextSpecification) => void;
  /**
   * Opens the documentation of this Session's workspace (the route composition wires it); the
   * Session's title names the reader's way back.
   */
  onOpenDocumentation?: (sessionTitle?: string) => void;
  /**
   * Opens that Specification's uncommitted workspace changes (the route composition wires it): a
   * Turn that ended badly after changing files offers it. Omitted: no such action.
   */
  onReviewChanges?: (specification: ContextSpecification) => void;
  /**
   * The uncommitted files of the Specification's checkout, when there is one (`useCheckoutChanges`):
   * a Turn that ended badly states the count once it was read after that Turn ended
   * (`useWorkspaceChangesAfterTurn`), and **Review workspace changes** is offered while there are
   * some or the count is not known. Absent: no checkout to read, so the outcome
   * says "may" and no review action leads to a dead end.
   */
  workspaceChanges?: WorkspaceChangesSource;
}) {
  const { t } = useTranslation();
  const reviewSpecification =
    sessionContext.specification?.status === 'ready'
      ? sessionContext.specification.value
      : undefined;
  // The shell hint "a non-stacking Secondary (the pinned Context tab, the side-panel toggle) can be
  // shown" — NOT the layout of the conversation, which `ManagedSessionConversation` reads from
  // `useWorkspaceLayout()` (workspace-dynamic-split.md "Resolved layout vs shell capability").
  const { supportsSplit } = useWorkspaceCapabilities();
  const [contextOpen, setContextOpen] = useState(true);
  // Registers Context as the pinned Secondary tab only on the split-capable (wide) layout where it
  // is the default declarative Secondary; every other root tab (a Task, a Turn's Work history, a
  // placeholder subject) opens beside it through `useSecondaryNavigation().openTab`, one tab per
  // object. `supportsSplit` gates it off on
  // the narrow/mobile layout, where Context is instead a runtime flow pushed via `navigation.open`
  // (SessionContext's `openStack` fallback) and must stay exactly as it behaves today — registering
  // the pinned tab there too would make that runtime flow's tab count reach 2 and spuriously show
  // the root-tab strip on narrow layouts.
  useRegisterPinnedSecondaryTab(
    supportsSplit && contextOpen ? { title: t('sessions.context.title') } : null,
  );
  // The conversation view is re-parented (and so remounted) when the layout switches between split
  // and stacked: the reader's position in it lives with the Session's feed, not with one mounted
  // view.
  const { feed, scrollPosition } = useMemo(
    () => ({
      feed: createSessionFeed(api, sessionId, owner, browserStorage()),
      scrollPosition: createConversationScrollPosition(),
    }),
    [api, sessionId, owner],
  );
  const { close: closeSecondary } = useSecondaryNavigation();
  const reveal = useCallback(
    async (artifact: Pick<ShownArtifact, 'artifactId' | 'version'>) => {
      if (!supportsSplit) {
        // On a phone the panel's screens lie over the conversation.
        await closeSecondary();
      }

      return revealArtifact(feed, artifact);
    },
    [feed, supportsSplit, closeSecondary],
  );
  // Read again here (the same `feed`, so always consistent with `ManagedSessionConversation`'s own
  // read of it): only the header above needs it in this component, everything else now lives in
  // that child — see its own doc comment for why the split exists at all.
  const state = useSyncExternalStore(feed.subscribe, feed.getSnapshot, feed.getSnapshot);
  useEffect(() => {
    feed.connect();

    return () => feed.disconnect();
  }, [feed]);
  const navigation = useSecondaryNavigation(),
    labels = useWorkspaceLabels(t('managedSession.title'));
  // The side panel shows when Context is registered or a runtime tab is visible; one press hides
  // all of it and the next restores what was active (`useSessionSidePanel`).
  const sidePanel = useSessionSidePanel(contextOpen, setContextOpen);
  const contextTitle = t('sessions.context.title');
  // A narrow Context flow does not survive into the split scheme next to the pinned Context tab.
  useDropNarrowContextOnSplit(contextTitle);

  const workStack = useMemo(() => createWorkInspector(api, feed, owner), [api, feed, owner]);
  const briefStack = useMemo(() => createStepBriefStack(api), [api]);
  const fileStack = useMemo(() => createWorkspaceFileStack(api), [api]);
  const snapshot = state.snapshot;
  const opened = !!snapshot;
  const showInConversation = useShowInConversation(reveal);
  useEffect(() => {
    if (opened && revealed) {
      void showInConversation(revealed);
    }
    // Once per visit: what follows is the person's own reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  const workspaceNow = useWorkspaceChangesAfterTurn(snapshot, workspaceChanges);
  // Started here and not loaded yet: the start values stand in for the snapshot's.
  const fallback = useStartedSessionFallback({
    owner,
    sessionId,
    hasSnapshot: !!snapshot,
    connection: state.connection,
  });
  // The provider catalogue feeds the composer's pickers only, so it is read for this Session, which
  // `session.manage` here authorizes (not `session.create`), and only by a caller who can manage
  // it (or who has just started it). The executor is named by the snapshot's own titles, which
  // `session.view` alone can read.
  const providers = useQuery({
    queryKey: ['managed-session-providers', owner, { sessionId }],
    queryFn: ({ signal }) => api.providers({ sessionId }, signal),
    enabled: snapshot ? snapshot.session.capabilities.manage : !!fallback.pending,
  });
  const sessionProviderId = snapshot?.session.providerId ?? fallback.providerId;
  const provider = providers.data?.items.find((item) => item.providerId === sessionProviderId);
  const selectedModelId = state.modelOverride ?? snapshot?.session.modelId ?? fallback.modelId;
  const selectedEffort = state.modelOverride
    ? state.effortOverride
    : (snapshot?.session.effort ?? fallback.effort);
  // `runningTurnId` ("Bieżąca tura" vs "Ostatnia tura" in Context's context-window caption) is
  // live Session state, so it comes from this feed's own snapshot — the same `activeTurn` the
  // Conversation's live Work block reads — not from the supplied Context view model. Until the
  // first snapshot arrives the supplied value (if any) stands.
  const runningTurnId = snapshot ? snapshot.activeTurn?.turnId : sessionContext.runningTurnId;
  // Work history: the Turn in flight, else the newest Turn the feed knows (not the last loaded
  // entry: older history never lowers it); "loading"
  // before the first snapshot, absent when the Session has no Turn yet.
  const workHistoryTurnId = snapshot
    ? (snapshot.activeTurn?.turnId ?? state.latestTurnId)
    : undefined;
  // Context's first section: the provider and the model/effort the composer has selected for the
  // next Turn, named by the snapshot's own titles (the Runtime resolves them as for a list row).
  // Only a model chosen in the composer, which needs Manage and so the catalogue, is named by the
  // catalogue.
  const sessionInfo = snapshot?.session;
  const executorProviderTitle = sessionInfo?.providerTitle;
  const executorModelTitle = state.modelOverride
    ? provider?.models.find((model) => model.modelId === state.modelOverride)?.title
    : sessionInfo?.modelTitle;
  const firstSnapshotFailed = !snapshot && !fallback.pending && state.connection === 'error';
  const executor = useMemo<ContextFact<SessionExecutor> | undefined>(() => {
    if (fallback.executor) {
      return fallback.executor;
    }

    if (!sessionInfo) {
      // No snapshot ever arrived and nothing started here stands in for it: the provider cannot
      // become known, so waiting would be a skeleton forever.
      return firstSnapshotFailed ? { status: 'unreadable' } : { status: 'loading' };
    }

    if (executorProviderTitle) {
      return {
        status: 'ready',
        value: {
          providerId: sessionInfo.providerId,
          providerTitle: executorProviderTitle,
          modelTitle: executorModelTitle,
          effort: executorModelTitle ? selectedEffort : undefined,
        },
      };
    }

    // The Runtime's catalogue does not know the Session's provider.
    return { status: 'missing', ref: { key: sessionInfo.providerId } };
  }, [
    sessionInfo,
    executorProviderTitle,
    firstSnapshotFailed,
    executorModelTitle,
    selectedEffort,
    fallback.executor,
  ]);
  const workHistory = useMemo<ContextFact<{ turnId: string }> | undefined>(
    () =>
      snapshot
        ? workHistoryTurnId
          ? { status: 'ready', value: { turnId: workHistoryTurnId } }
          : undefined
        : // A Session just started here has no Turn yet: nothing to wait for.
          fallback.pending
          ? undefined
          : firstSnapshotFailed
            ? { status: 'unreadable' }
            : { status: 'loading' },
    [snapshot, workHistoryTurnId, fallback.pending, firstSnapshotFailed],
  );
  // Live telemetry from the same feed's stream; a supplied Context view model (Storybook) wins.
  const telemetry = useSessionTelemetry(api, sessionId, owner, feed.subscribeTelemetry);
  const canManage = !!snapshot?.session.capabilities.manage;
  const limitsRefresh = useMemo<LimitsRefreshControl | undefined>(
    () =>
      canManage ? { ...telemetry.state.refresh, refresh: telemetry.refreshLimits } : undefined,
    [canManage, telemetry.state.refresh, telemetry.refreshLimits],
  );
  const contextValue = useMemo<SessionContextViewModel>(
    () => ({
      ...sessionContext,
      runningTurnId,
      executor: sessionContext.executor ?? executor,
      workHistory: sessionContext.workHistory ?? workHistory,
      ...(sessionContext.telemetry ? {} : { telemetry: telemetry.state.snapshot, limitsRefresh }),
    }),
    [sessionContext, runningTurnId, executor, workHistory, telemetry.state.snapshot, limitsRefresh],
  );

  // Folded into the real page header's own low-emphasis `status`/`subtitle` slots (a dedicated, bordered
  // status/provider row would read as a second header competing with this one for space,
  // especially on narrow widths) instead of a standalone row in the conversation
  // flow. Nothing it showed is dropped: the connection/activity text and the mock-provider safety
  // note both still render, just as the header's own muted subtitle; `role="status"` keeps the
  // same live-region announcement the old row's `<span role="status">` gave screen reader users.
  // When the active Turn's Work block already shows what is happening right now (with its own
  // spinner), the header keeps only the coarse Session state ("Praca trwa") — the detailed live fact
  // appears once, in the block, never twice.
  const liveInConversation =
    !!snapshot && !!liveActivity(snapshot.activeTurn, snapshot.currentActivity);
  // One fact, first match wins (full-session.md "Session actions"): a connection that is not up,
  // then archived, then an unknown Turn outcome, then the current activity / readiness.
  const archived = !!snapshot?.session.archivedAt;
  const unknownTurn = snapshot?.activeTurn?.state === 'unknown';
  const activityLabel = snapshot
    ? state.connection !== 'connected'
      ? t(`managedSession.${state.connection}`)
      : archived
        ? t('managedSession.sessionActions.archivedSubtitle')
        : unknownTurn
          ? t('managedSession.turnUnknown')
          : snapshot.session.agentAttempt?.taskChanges?.some(({ state }) => state === 'open')
            ? t('managedSession.requiresAttention')
            : liveInConversation
              ? t(`managedSession.${snapshot.session.readiness}`)
              : (snapshot.currentActivity?.label ??
                t(`managedSession.${snapshot.session.readiness}`))
    : fallback.subtitle;
  const isWaitingOnProvider =
    !!snapshot &&
    state.connection === 'connected' &&
    !archived &&
    !unknownTurn &&
    !liveInConversation &&
    snapshot.currentActivity?.kind === 'waiting';
  // The raw provider id ("claude", "codex", …) is not shown on its own anymore (not meaningful to a user who already sees the active
  // model via the composer's own Model picker). Only the mock-provider safety caveat survives, since it carries
  // real operational meaning ("nothing you do here persists"), not mere identity.
  const mockNote =
    snapshot?.session.providerId === 'mock' ? t('managedSession.mockNote') : undefined;
  // Activity first, mock-note second: `WorkspaceHeaderIdentity`'s subtitle is a single truncated
  // line, so if space runs out on a narrow header the less operationally urgent mock-provider
  // caveat is what gets clipped, never the "is the agent working/stuck" signal.
  const headerSubtitle =
    activityLabel || mockNote ? (
      <span role="status">
        {activityLabel && mockNote ? `${activityLabel} · ${mockNote}` : (activityLabel ?? mockNote)}
      </span>
    ) : undefined;
  const contextAction: WorkspaceHeaderAction | undefined = !supportsSplit
    ? {
        id: 'context',
        label: t('sessions.context.title'),
        icon: productIcons.context,
        // Directly tappable on narrow instead of buried in the generic "More actions" overflow
        // (full-session.md "Secondary tabs"'s `[Context]` pill); `'always'` wins the single
        // narrow direct slot regardless of this header's own measured width.
        direct: 'always',
        onPress: () => void navigation.open(sessionContextStack, {}),
      }
    : {
        // Split layout: Context as a secondary action (interaction-model.md "Visual
        // conventions"): the Context icon and label, quieter than Continue or Start. It is a
        // persistent toggle that hides and shows the side panel Context heads, with every opened
        // tab. With the tab rail shown the panel has no close of its own, so this is the one way to
        // hide it. Hiding keeps the tabs and their stacks (`navigation.close` retains them);
        // showing again restores Context and the tab that was active.
        id: 'context',
        label: t('sessions.context.title'),
        icon: productIcons.context,
        presentation: 'icon',
        labelWhenWide: true,
        pressed: sidePanel.sidePanelOpen,
        direct: 'always',
        onPress: () => void sidePanel.toggle(),
      };
  // Replaces the old status row's own Retry button (`state.connection === 'error'`), which this
  // pass removes along with the rest of that row.
  const retryConnectionAction: WorkspaceHeaderAction | undefined =
    snapshot && state.connection === 'error'
      ? {
          id: 'retry-connection',
          label: t('common.retry'),
          icon: 'refresh',
          onPress: () => feed.connect(),
        }
      : undefined;
  // Rename/archive/delete live in the header's "…" menu (never direct, so the Context action keeps
  // the single narrow direct slot); their dialogs mount below.
  const [composerFocusRequested, setComposerFocusRequested] = useState(false);
  const onComposerFocused = useCallback(() => setComposerFocusRequested(false), []);
  const sessionActions = useSessionActions({
    api,
    sessionId,
    session: snapshot?.session,
    activeTurn: snapshot?.activeTurn,
    onUnarchived: () => setComposerFocusRequested(true),
    onChanged: onSessionChanged,
    onDeleted: () => {
      // Nothing is left to stream; the route leaves this screen.
      feed.disconnect();
      onSessionDeleted?.();
    },
  });
  // Gated by the Session's own capabilities, so only once its projection is known.
  const stopAction: WorkspaceHeaderAction | undefined =
    snapshot?.interaction?.kind === 'question' &&
    snapshot.activeTurn &&
    snapshot.activeTurn.state !== 'unknown' &&
    snapshot.session.capabilities.cancel &&
    !snapshot.session.archivedAt
      ? {
          id: 'cancel-turn',
          label: t('managedSession.cancel'),
          icon: Square,
          direct: 'never',
          disabled: state.commandBusy,
          onPress: () => void feed.cancel(),
        }
      : undefined;
  const headerActions = [
    stopAction,
    contextAction,
    retryConnectionAction,
    ...(snapshot ? sessionActions.actions : []),
  ].filter(Boolean) as WorkspaceHeaderAction[];

  // The delete closes this Session's stream, and the reconnect answers 404 — often before the
  // DELETE's own answer. While this view's delete holds, that is its success, not "deleted
  // elsewhere".
  const deletion = sessionActions.deletion;
  const goneByOwnDelete = state.notFound && deletion.holds;
  useEffect(() => {
    if (goneByOwnDelete) {
      deletion.confirmGone();
    }
  }, [goneByOwnDelete, deletion]);

  // An agent step Session by its step (and Task); a title the owner gave it wins.
  const shownTitle = snapshot
    ? sessionTitleOf(snapshot.session.title, snapshot.session.agentStep)
    : undefined;
  const sessionTitle = shownTitle ?? fallback.title;
  const openDocumentation = useMemo(
    () => (onOpenDocumentation ? () => onOpenDocumentation(sessionTitle) : undefined),
    [onOpenDocumentation, sessionTitle],
  );
  // The workflow step the Session was made for: Context's workflow sections (its Changes). A
  // file's current version opens in the Session's file viewer, as a file reference does.
  const stepAttempts = snapshot?.session.stepAttempts;
  const workflowContext = useMemo<SessionWorkflowContext | undefined>(
    () =>
      workflowSpecification && snapshot?.session.agentStep
        ? {
            specId: workflowSpecification.specId,
            collection: workflowSpecification.collection,
            attempts: stepAttempts ?? [],
            openWorkspaceFile: (path: string) => {
              const params = { sessionId, path };
              fileStack.selectLine(params);
              void (supportsSplit
                ? navigation.openTab(fileStack, params)
                : navigation.open(fileStack, params));
            },
          }
        : undefined,
    [
      workflowSpecification,
      snapshot?.session.agentStep,
      stepAttempts,
      sessionId,
      fileStack,
      supportsSplit,
      navigation,
    ],
  );

  if (state.notFound && !deletion.holds) {
    return <SessionNotFoundView onGoToSpecifications={onGoToSpecifications} />;
  }

  return (
    <SessionContextSourceProvider
      sessionId={sessionId}
      value={contextValue}
      onOpenSpecification={onOpenSpecification}
      onOpenDocuments={onOpenDocuments}
      onOpenDocumentation={openDocumentation}
      workStack={workStack}
      {...(workflowContext ? { workflow: workflowContext } : {})}
    >
      <SessionArtifactsProvider
        sessionId={sessionId}
        owner={owner}
        api={api.artifacts}
        ready={!!snapshot}
        subscribe={feed.subscribeArtifacts}
      >
        <AnswerSenderProvider>
          <ArtifactPreviewProvider reveal={reveal}>
            <AppWorkspace scroll="workspace" fit="available" split="dynamic" labels={labels}>
              <AppWorkspace.Primary
                header={
                  <WorkspaceHeader
                    // The Session icon says what the page is (interaction-model.md "Page identity"); the
                    // agent is named once, by the transcript's speaker line.
                    icon={productIcons.session.item}
                    title={
                      namingPending
                        ? t('sessionNaming.provisionalTitle')
                        : (sessionTitle ?? t('managedSession.title'))
                    }
                    subtitle={headerSubtitle}
                    status={
                      isWaitingOnProvider ? (
                        <Spinner size="sm" />
                      ) : namingPending ? (
                        <SessionNamingStatus />
                      ) : undefined
                    }
                    actions={headerActions}
                    labels={{ moreActions: t('common.moreActions') }}
                  />
                }
              >
                <ManagedSessionConversation
                  api={api}
                  sessionId={sessionId}
                  feed={feed}
                  scrollPosition={scrollPosition}
                  navigation={navigation}
                  workStack={workStack}
                  briefStack={briefStack}
                  fileStack={fileStack}
                  provider={provider}
                  selectedModelId={selectedModelId}
                  selectedEffort={selectedEffort}
                  started={fallback.pending}
                  unarchive={sessionActions.unarchive}
                  composerFocusRequested={composerFocusRequested}
                  onComposerFocused={onComposerFocused}
                  reviewChanges={
                    onReviewChanges && reviewSpecification && workspaceNow?.reviewable
                      ? () => onReviewChanges(reviewSpecification)
                      : undefined
                  }
                  workspaceChanges={workspaceNow?.count}
                  {...(workflowSpecification ? { workflowSpecification } : {})}
                />
                {sessionActions.dialogs}
              </AppWorkspace.Primary>
              {/* Context is the default split-capable Secondary (full-session.md "Secondary tabs"):
          open by default, stays closed once the user explicitly closes it, and is restored
          by the Primary "Context" action — on narrow layouts it opens the Context Secondary stack;
          on split-capable layouts it reappears whenever Context is closed, so there is always a
          way back in regardless of `supportsSplit` (§24.2). */}
              <AppWorkspace.Secondary
                open={contextOpen}
                onOpenChange={setContextOpen}
                header={<WorkspaceHeader title={t('sessions.context.title')} headingLevel={2} />}
              >
                <SessionContext
                  sessionId={sessionId}
                  value={contextValue}
                  onOpenSpecification={onOpenSpecification}
                  onOpenDocuments={onOpenDocuments}
                  onOpenDocumentation={openDocumentation}
                  workStack={workStack}
                  {...(workflowContext ? { workflow: workflowContext } : {})}
                />
              </AppWorkspace.Secondary>
            </AppWorkspace>
          </ArtifactPreviewProvider>
        </AnswerSenderProvider>
      </SessionArtifactsProvider>
    </SessionContextSourceProvider>
  );
}
