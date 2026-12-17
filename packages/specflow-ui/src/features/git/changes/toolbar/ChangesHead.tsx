import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns2, ListChevronsDownUp, ListChevronsUpDown } from 'lucide-react';
import { IconButton, cn, type IconGlyph } from '@nevo/ui';
import { CHANGES_TOOLBAR_HEIGHT } from '../list/FileSection';
import { useElementWidth } from '../useElementSize';

/** The toolbar's inline padding and the gap between the identity and the actions, in px. */
const ROW_CHROME = 24 + 16;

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
      variant={pressed ? 'secondary' : 'ghost'}
      icon={icon}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className="pointer-coarse:size-11"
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

/** The diff-wide actions (contract §4.3) after Jump to file: Split, Wrap, Collapse all, Full width. */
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
 * The identity and the sticky toolbar (contract §4.1, §4.3 and the owner's correction): in a wide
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
        <div className={cn(FACTS_ROW, 'flex-wrap px-4 py-1')} data-changes-identity="">
          {facts}
        </div>
      )}
      {toolbar ? (
        <div
          className="sticky top-0 z-10 flex min-w-0 items-center gap-4 border-b border-border-subtle bg-workspace-material px-3"
          style={{ height: CHANGES_TOOLBAR_HEIGHT }}
          role="toolbar"
          aria-label={t('git.changes.toolbar')}
          data-changes-toolbar={oneRow ? 'one-row' : 'two-rows'}
        >
          {oneRow ? (
            <div className={cn(FACTS_ROW, 'pl-1')} data-changes-identity="">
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
    </>
  );
}
