import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns2, ListChevronsDownUp, ListChevronsUpDown } from 'lucide-react';
import { IconButton, cn, type IconGlyph } from '@nevo/ui';
import { useElementWidth } from '../useElementSize';
import { CHANGES_TOOLBAR_HEIGHT, CHANGES_TOOLBAR_TOP, useScrolledUnder } from './toolbarFrame';

/** The toolbar's inline padding and the gap between the identity and the actions, in px. */
const ROW_CHROME = 32 + 16;

/** The identity's row classes, in a row of its own and inside the toolbar. */
const FACTS_ROW = 'flex min-w-0 items-center gap-x-3 gap-y-0.5 text-body-sm text-content-secondary';

function Toggle({
  icon,
  label,
  pressed,
  onPress,
}: {
  readonly icon: IconGlyph;
  readonly label: string;
  readonly pressed: boolean;
  readonly onPress: () => void;
}) {
  return (
    <IconButton
      size="sm"
      variant="ghost"
      icon={icon}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      // The DS toggle's "on" (`WorkspaceHeader`'s icon toggles): the accent as a tint and the icon
      // in the accent, on the same ghost button as Collapse all beside it.
      className="pointer-coarse:size-11 aria-pressed:bg-action-primary/15 aria-pressed:text-action-primary aria-pressed:hover:bg-action-primary/20"
      onClick={onPress}
    />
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

/** The diff-wide actions after Jump to file: Split, Wrap, Collapse all, Full width. */
export function ChangesToolbarActions({
  splitOffered,
  split,
  onSplit,
  wrap,
  onWrap,
  anyExpanded,
  onToggleAll,
  fullWidthOffered,
  fullWidth,
  onFullWidth,
}: ChangesToolbarActionsProps) {
  const { t } = useTranslation();
  const toggleAllLabel = anyExpanded ? t('git.changes.collapseAll') : t('git.changes.expandAll');

  return (
    <span className="flex shrink-0 items-center gap-0.5">
      {splitOffered ? (
        <Toggle
          icon={Columns2}
          label={t('git.changes.splitView')}
          pressed={split}
          onPress={onSplit}
        />
      ) : null}
      <Toggle icon="wrap" label={t('git.changes.wrapLines')} pressed={wrap} onPress={onWrap} />
      {/* A list with chevrons that close in (collapse) or open out (expand): never a glyph that reads as Close. */}
      <IconButton
        size="sm"
        variant="ghost"
        icon={anyExpanded ? ListChevronsDownUp : ListChevronsUpDown}
        aria-label={toggleAllLabel}
        title={toggleAllLabel}
        className="pointer-coarse:size-11"
        disabled={!onToggleAll}
        onClick={onToggleAll}
      />
      {fullWidthOffered ? (
        <Toggle
          icon="fullscreen"
          label={t('git.changes.fullWidth')}
          pressed={fullWidth}
          onPress={onFullWidth}
        />
      ) : null}
    </span>
  );
}

/**
 * The identity and the sticky toolbar (changes-viewer.md, "Identity and toolbar"): in a wide
 * pane the identity's facts and the actions share ONE sticky toolbar row; only when they do not fit
 * on one line does the identity take a row of its own above the toolbar, which then scrolls away.
 * A phone (the sheet layout, Jump to file filling the free width) always uses two rows.
 */
export function ChangesHead({
  facts,
  jump,
  actions,
  sheet,
  width,
  toolbar = true,
}: {
  /** The identity's facts (rendered twice: once hidden to measure their one-line width). */
  readonly facts: ReactNode;
  readonly jump: ReactNode;
  readonly actions: ReactNode;
  readonly sheet: boolean;
  /** The viewer's width. */
  readonly width: number;
  /** False in a commit-level state: the identity alone, no toolbar. */
  readonly toolbar?: boolean;
}) {
  const { t } = useTranslation();
  const [measured, setMeasured] = useState<HTMLElement | null>(null);
  const [actionsElement, setActionsElement] = useState<HTMLElement | null>(null);
  const [toolbarElement, setToolbarElement] = useState<HTMLElement | null>(null);
  const [below, setBelow] = useState<HTMLElement | null>(null);
  const scrolledUnder = useScrolledUnder(toolbarElement, below);
  const factsWidth = useElementWidth(measured);
  const actionsWidth = useElementWidth(actionsElement);
  const oneRow =
    toolbar &&
    !sheet &&
    width > 0 &&
    factsWidth > 0 &&
    factsWidth + actionsWidth + ROW_CHROME <= width;

  return (
    <>
      {/* The facts' one-line width, whatever the layout shows. */}
      <div aria-hidden="true" inert className="invisible absolute top-0 left-0 h-0 overflow-hidden">
        <div ref={setMeasured} className={cn(FACTS_ROW, 'w-max whitespace-nowrap')}>
          {facts}
        </div>
      </div>
      {oneRow ? null : (
        // The body's inset and top padding of the sibling screens (`AppWorkspaceBody` md: 16 px);
        // the toolbar's own 8 px (6 px with a mouse) follow it.
        <div className={cn(FACTS_ROW, 'flex-wrap px-4 pt-4')} data-changes-identity="">
          {facts}
        </div>
      )}
      {toolbar ? (
        <div
          ref={setToolbarElement}
          className={cn(
            'sticky z-10 flex min-w-0 items-center gap-4 px-4',
            // Part of the surface until content scrolls under it; then the bar a docked bar is
            // (opaque, the surface's material) with the scroll edge's shadow below it.
            scrolledUnder && 'workspace-docked-bar',
          )}
          style={{ top: CHANGES_TOOLBAR_TOP, height: CHANGES_TOOLBAR_HEIGHT }}
          role="toolbar"
          aria-label={t('git.changes.toolbar')}
          data-changes-toolbar={oneRow ? 'one-row' : 'two-rows'}
          data-scrolled-under={scrolledUnder ? 'true' : undefined}
        >
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-x-0 top-full h-5 bg-linear-to-b from-scroll-edge-indicator to-transparent opacity-0 transition-opacity',
              scrolledUnder && 'opacity-100',
            )}
          />
          {oneRow ? (
            <div className={FACTS_ROW} data-changes-identity="">
              {facts}
            </div>
          ) : null}
          <div
            ref={setActionsElement}
            className={cn('flex min-w-0 items-center gap-1', sheet ? 'flex-1' : 'ml-auto shrink-0')}
          >
            {jump}
            {actions}
          </div>
        </div>
      ) : null}
      {toolbar ? <div ref={setBelow} aria-hidden="true" className="h-0" /> : null}
    </>
  );
}
