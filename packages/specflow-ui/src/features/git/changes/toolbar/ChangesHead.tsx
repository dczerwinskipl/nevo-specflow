import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns2, Copy, ListChevronsDownUp, ListChevronsUpDown } from 'lucide-react';
import type { CommitChanges } from '@nevo/specflow-contracts/documents';
import {
  Icon,
  IconButton,
  MenuItem,
  MenuSeparator,
  OverflowMenu,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
  type IconGlyph,
} from '@nevo/ui';
import { copyText } from '../../../../shared/clipboard/copyText';
import { RangeToolbarIdentity, namedRange } from '../identity/IdentityFacts';
import { shortSha, useChangesTitle, type ChangesIdentity } from '../identity/identity';
import type { ChangesSource } from '../source';
import { Counts } from '../list/fileParts';
import { useElementWidth } from '../useElementSize';
import { Freshness, type ChangesFreshness } from './Freshness';
import { CHANGES_TOOLBAR_HEIGHT, useScrolledUnder } from './toolbarFrame';

/** The identity's row classes, in a row of its own (a phone, a commit-level state). */
const FACTS_ROW = 'flex min-w-0 items-center gap-x-3 gap-y-0.5 text-body-sm text-content-secondary';

/** The toolbar's inline padding (16 px each side), in px. */
const TOOLBAR_PADDING = 32;
/** The gap between the title and the controls, and between the controls' parts, in px. */
const TITLE_GAP = 16;
const PART_GAP = 4;
/**
 * The title's least width before the diff actions leave the row for ⋯ (about 15 characters): a
 * longer title truncates in the row first.
 */
const TITLE_MIN = 120;
/**
 * The least width of a viewer that shows the counts beside the time the list was read. Below it the
 * time needs their room; Jump to file has them.
 */
const COUNTS_BESIDE_TIME = 440;
/**
 * The least width of a viewer that shows Full width beside that time. Below it Full width is in ⋯:
 * the clock stays whole, also after a failed refresh of a list of a thousand files read the day before.
 */
const FULL_WIDTH_BESIDE_TIME = 380;

/**
 * One icon action, drawn as the Documents screen draws its tool buttons (Contents, Guidance, Edit):
 * a small ghost icon button with its words as a tooltip, touch targets reaching 44 px by the DS hit
 * area. A toggle that is on takes the selected surface, as Documents' Contents and Guidance do.
 */
function ToolbarIconAction({
  icon,
  label,
  pressed,
  disabled = false,
  onPress,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  /** A toggle's state; absent for a plain action. */
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onPress: (() => void) | undefined;
}) {
  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            size="sm"
            variant="ghost"
            icon={icon}
            aria-label={label}
            aria-pressed={pressed}
            // Inside a floating Glass group the button is round, as Documents' Edit there is.
            className="aria-pressed:bg-surface-selected aria-pressed:text-content-primary [.mobile-floating-navigation\_\_group_&]:rounded-full"
            disabled={disabled}
            onClick={onPress}
          />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export interface ChangesToolbarActionsProps {
  /** Split view is offered (the viewer is at least 1 100 px wide). */
  readonly splitOffered: boolean;
  readonly split: boolean;
  readonly onSplit: () => void;
  readonly wrap: boolean;
  readonly onWrap: () => void;
  /** Some visible card is expanded: the button collapses all, else it expands all. */
  readonly anyExpanded: boolean;
  /** `undefined` while there is nothing to collapse or expand (the manifest loads). */
  readonly onToggleAll: (() => void) | undefined;
  /** Full width is offered (the workspace splits). */
  readonly fullWidthOffered: boolean;
  readonly fullWidth: boolean;
  readonly onFullWidth: () => void;
}

/** The diff-wide actions: Split (where offered), Wrap and Collapse all / Expand all. */
export function ChangesToolbarActions({
  splitOffered,
  split,
  onSplit,
  wrap,
  onWrap,
  anyExpanded,
  onToggleAll,
}: ChangesToolbarActionsProps) {
  const { t } = useTranslation();
  const toggleAllLabel = anyExpanded ? t('git.changes.collapseAll') : t('git.changes.expandAll');

  return (
    <span className="flex shrink-0 items-center gap-0.5">
      {splitOffered ? (
        <ToolbarIconAction
          icon={Columns2}
          label={t('git.changes.splitView')}
          pressed={split}
          onPress={onSplit}
        />
      ) : null}
      <ToolbarIconAction
        icon="wrap"
        label={t('git.changes.wrapLines')}
        pressed={wrap}
        onPress={onWrap}
      />
      {/* A list with chevrons that close in (collapse) or open out (expand): never a glyph that reads as Close. */}
      <ToolbarIconAction
        icon={anyExpanded ? ListChevronsDownUp : ListChevronsUpDown}
        label={toggleAllLabel}
        disabled={!onToggleAll}
        onPress={onToggleAll}
      />
    </span>
  );
}

/**
 * The identity in a row of its own (changes-viewer.md, "Identity and toolbar"): on a phone, where
 * the controls are in the screen's header and floating row (`StackedControls`), and in a
 * commit-level state, which has no toolbar. Here the copyable sha stays in view.
 */
export function ChangesHead({
  facts,
  spaced = false,
}: {
  readonly facts: ReactNode;
  /** Room between the facts and the first file (`ChangesViewerProps.namedByHost`). */
  readonly spaced?: boolean;
}) {
  return (
    // The body's inset and top padding of the sibling screens (`AppWorkspaceBody` md: 16 px).
    <div
      className={cn(FACTS_ROW, 'flex-wrap px-4 pt-4', spaced && 'pb-3.5')}
      data-changes-identity=""
    >
      {facts}
    </div>
  );
}

/** A toggle in ⋯: its state as a check, spoken as checked. */
function MenuToggle({
  icon,
  label,
  checked,
  onSelect,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly checked: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <MenuItem
      role="menuitemcheckbox"
      aria-checked={checked}
      leadingIcon={icon}
      shortcut={checked ? <Icon name="check" size="sm" aria-hidden="true" /> : null}
      onSelect={onSelect}
    >
      {label}
    </MenuItem>
  );
}

/**
 * The pane's one compact toolbar row (changes-viewer.md, "Identity and toolbar"), sticky at the
 * viewer's top: the attempt on the left (it truncates); on the right the files pill (Jump to file),
 * the commit's `+N −M`, a separator, the diff actions, Full width where the workspace splits and ⋯
 * with Copy commit id. The short sha follows the title, muted, only where no tab names the commit
 * (`showSha`: the viewer is pushed onto a history or replaces Now, and the header reads "Changes");
 * it truncates before the title. Where the host's header names what is shown (`namedByHost`) the row
 * leaves the title out and keeps the rest: a commit's sha and who made it when, a range's base and
 * branch, when the uncommitted files were read. ⋯ names the commit over its items. When the viewer is too narrow
 * for the diff actions beside a readable title, they move into ⋯, and so does Full width where the time
 * needs its room: the row never wraps.
 */
export function ChangesToolbar({
  identity,
  source,
  showSha,
  namedByHost,
  freshness,
  totals,
  jump,
  actions,
  width,
}: {
  readonly identity: ChangesIdentity;
  /** What is shown: a range names its base and head (`RangeToolbarIdentity`) whatever `showSha`. */
  readonly source: ChangesSource;
  /** No tab names the commit (the header reads "Changes"): the row shows the short sha. */
  readonly showSha: boolean;
  readonly namedByHost: boolean;
  /** A live source's: when it was read, and Refresh. */
  readonly freshness: ChangesFreshness | undefined;
  /** `undefined` while the manifest loads: the counts are a skeleton. */
  readonly totals: CommitChanges['totals'] | undefined;
  /** The files pill with its picker (`JumpToFile`). */
  readonly jump: ReactNode;
  readonly actions: ChangesToolbarActionsProps;
  /** The viewer's width: what the row has to fit in. */
  readonly width: number;
}) {
  const { t } = useTranslation();
  const [toolbarElement, setToolbarElement] = useState<HTMLElement | null>(null);
  const [below, setBelow] = useState<HTMLElement | null>(null);
  const [filesElement, setFilesElement] = useState<HTMLElement | null>(null);
  const [tailElement, setTailElement] = useState<HTMLElement | null>(null);
  const [measuredActions, setMeasuredActions] = useState<HTMLElement | null>(null);
  const scrolledUnder = useScrolledUnder(toolbarElement, below);
  const filesWidth = useElementWidth(filesElement);
  const tailWidth = useElementWidth(tailElement);
  const actionsWidth = useElementWidth(measuredActions);
  const title = useChangesTitle(identity);
  const named = namedRange(source, identity);
  const range = source.kind === 'range' ? source : undefined;
  const sha = source.kind === 'commit' ? source.sha : undefined;
  const menuLabel = range
    ? `${title} · ${shortSha(range.base)} → ${shortSha(range.head)}`
    : sha
      ? `${title} · ${shortSha(sha)}`
      : title;
  // The diff actions stay in the row while the title keeps its least width beside everything else.
  const actionsInline =
    width <= 0 ||
    filesWidth +
      tailWidth +
      actionsWidth +
      3 * PART_GAP +
      TITLE_GAP +
      TOOLBAR_PADDING +
      TITLE_MIN <=
      width;
  // By the width alone: the counts are part of what `actionsInline` measures.
  const timeNeeds = (least: number) => freshness !== undefined && width > 0 && width < least;
  const countsGiveWay = timeNeeds(COUNTS_BESIDE_TIME);
  const fullWidthInMenu = actions.fullWidthOffered && timeNeeds(FULL_WIDTH_BESIDE_TIME);
  const toggleAllLabel = actions.anyExpanded
    ? t('git.changes.collapseAll')
    : t('git.changes.expandAll');
  const separator = (
    <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border-default" />
  );
  const inlineActions = (
    <>
      {separator}
      <ChangesToolbarActions {...actions} />
    </>
  );

  return (
    <>
      <div
        ref={setToolbarElement}
        className={cn(
          'sticky top-0 z-10 flex min-w-0 items-center px-4',
          // Part of the surface until content scrolls under it; then the bar a docked bar is
          // (opaque, the surface's material) with the scroll edge's shadow below it.
          scrolledUnder && 'workspace-docked-bar',
        )}
        style={{ height: CHANGES_TOOLBAR_HEIGHT, gap: TITLE_GAP }}
        role="toolbar"
        aria-label={t('git.changes.toolbar')}
        data-changes-toolbar=""
        data-changes-actions={actionsInline ? 'inline' : 'menu'}
        data-scrolled-under={scrolledUnder ? 'true' : undefined}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-x-0 top-full h-5 bg-linear-to-b from-scroll-edge-indicator to-transparent opacity-0 transition-opacity',
            scrolledUnder && 'opacity-100',
          )}
        />
        {/* The diff actions' width, whether the row shows them or ⋯ holds them. */}
        <span
          aria-hidden="true"
          inert
          className="invisible absolute top-0 left-0 h-0 overflow-hidden"
        >
          <span ref={setMeasuredActions} className="flex w-max items-center">
            {inlineActions}
          </span>
        </span>
        <div
          className="@container/changes-identity flex min-w-0 flex-1 items-center gap-2 text-body-sm text-content-secondary"
          data-changes-identity=""
        >
          {named ? (
            <RangeToolbarIdentity
              source={named.source}
              identity={named.identity}
              title={namedByHost ? undefined : title}
            />
          ) : namedByHost ? null : (
            <span className="min-w-0 truncate text-label-md text-content-primary" title={title}>
              {title}
            </span>
          )}
          {sha && (showSha || namedByHost) ? (
            // Shrinks well ahead of the title (flex shrink is weighted by width): it gives way first.
            <span
              className="min-w-0 shrink-[100] truncate font-mono text-content-secondary"
              data-changes-sha=""
            >
              {shortSha(sha)}
            </span>
          ) : null}
          {namedByHost && identity.kind === 'commit' && identity.detail ? (
            <span className="min-w-0 truncate" title={identity.detail}>
              {`· ${identity.detail}`}
            </span>
          ) : null}
          {identity.kind === 'attempt' && identity.workInProgress ? (
            <span
              className="inline-flex shrink-0 text-status-attention"
              title={t('git.changes.workInProgress')}
            >
              <Icon name="triangle-alert" size="sm" aria-hidden="true" />
              <span className="sr-only">{t('git.changes.workInProgress')}</span>
            </span>
          ) : null}
          {'subject' in identity && identity.subject ? (
            <span className="min-w-0 shrink-[2] truncate" title={identity.subject}>
              {t('git.changes.subject', { title: identity.subject })}
            </span>
          ) : null}
          {freshness ? <Freshness freshness={freshness} /> : null}
        </div>
        <div className="flex shrink-0 items-center" style={{ gap: PART_GAP }}>
          <span
            ref={setFilesElement}
            className="flex items-center gap-2 text-body-sm"
            data-changes-files=""
          >
            {jump}
            {totals ? (
              totals.additions + totals.deletions > 0 && !countsGiveWay ? (
                <Counts additions={totals.additions} deletions={totals.deletions} />
              ) : null
            ) : (
              <Skeleton className="h-3 w-14" />
            )}
          </span>
          {actionsInline ? inlineActions : null}
          <span ref={setTailElement} className="flex items-center gap-0.5">
            {actions.fullWidthOffered && !fullWidthInMenu ? (
              <ToolbarIconAction
                icon="fullscreen"
                label={t('git.changes.fullWidth')}
                pressed={actions.fullWidth}
                onPress={actions.onFullWidth}
              />
            ) : null}
            {/* Uncommitted files and a conflict have no commit to copy: no menu while it has no item. */}
            {sha || range || !actionsInline || fullWidthInMenu ? (
              <OverflowMenu
                size="sm"
                label={menuLabel}
                triggerLabel={t('common.moreActions')}
                title={t('common.moreActions')}
              >
                {fullWidthInMenu ? (
                  <MenuToggle
                    icon="fullscreen"
                    label={t('git.changes.fullWidth')}
                    checked={actions.fullWidth}
                    onSelect={actions.onFullWidth}
                  />
                ) : null}
                {actionsInline ? null : (
                  <>
                    {actions.splitOffered ? (
                      <MenuToggle
                        icon={Columns2}
                        label={t('git.changes.splitView')}
                        checked={actions.split}
                        onSelect={actions.onSplit}
                      />
                    ) : null}
                    <MenuToggle
                      icon="wrap"
                      label={t('git.changes.wrapLines')}
                      checked={actions.wrap}
                      onSelect={actions.onWrap}
                    />
                    <MenuItem
                      leadingIcon={actions.anyExpanded ? ListChevronsDownUp : ListChevronsUpDown}
                      disabled={!actions.onToggleAll}
                      onSelect={actions.onToggleAll}
                    >
                      {toggleAllLabel}
                    </MenuItem>
                    {sha || range ? <MenuSeparator /> : null}
                  </>
                )}
                {range ? (
                  <>
                    <MenuItem leadingIcon={Copy} onSelect={() => void copyText(range.base)}>
                      {t('git.changes.copyBaseSha')}
                    </MenuItem>
                    <MenuItem leadingIcon={Copy} onSelect={() => void copyText(range.head)}>
                      {t('git.changes.copyHeadSha')}
                    </MenuItem>
                  </>
                ) : null}
                {sha ? (
                  <MenuItem leadingIcon={Copy} onSelect={() => void copyText(sha)}>
                    {t('git.changes.copySha')}
                  </MenuItem>
                ) : null}
              </OverflowMenu>
            ) : null}
          </span>
        </div>
      </div>
      <div ref={setBelow} aria-hidden="true" className="h-0" />
    </>
  );
}
