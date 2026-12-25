import type { KeyboardEvent, ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Icon, InformationList, Typography, cn } from '@nevo/ui';
import { listboxIndex } from '../../../shared/context-switcher/listboxKeys';
import { TreePane } from '../../../shared/document-tree/TreePaneLayout';
import { treePaneTextClassName } from '../../../shared/document-tree/treePane';
import type { SettingsListPageId } from '../pages/settingsPages';
import { PlaceLink, settingsTarget } from '../pages/settingsPlace';
import { ProblemMark } from '../parts/ProblemMark';
import { rowLinkClassName } from '../parts/rowStyles';
import type { SettingsEntry } from './settingsEntries';

/** The arrows, Home and End move between the entries; Enter opens the focused one. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const links = [...event.currentTarget.querySelectorAll<HTMLElement>('a')];
  const index = links.findIndex((link) => link === event.target);
  const next = index < 0 ? null : listboxIndex(event.key, index, links.length);
  if (next !== null) {
    event.preventDefault();
    links[next]?.focus();
  }
}

/**
 * The entries of a List + Details page. Beside the open entry (`selected`) they are a choice of
 * what the details show; as a page of their own each leads on, and Back returns to the list.
 */
export function EntryRows({
  page,
  entries,
  selected,
  leadsOn = false,
}: {
  page: SettingsListPageId;
  entries: readonly SettingsEntry[];
  selected?: string;
  leadsOn?: boolean;
}) {
  const row = (entry: SettingsEntry) => {
    const current = !leadsOn && entry.id === selected;
    const className = cn('text-body-md text-content-primary', current && 'font-semibold');
    const place = { page, item: entry.id };

    return (
      <InformationList.Item
        key={entry.id}
        interactive
        className={cn('py-2', current && 'bg-surface-selected')}
      >
        <span className="flex h-5 w-4 shrink-0 items-center justify-center self-start text-content-secondary">
          {entry.icon}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5 [overflow-wrap:anywhere]">
          {leadsOn ? (
            <PlaceLink place={place} stretched className={className}>
              {entry.title}
            </PlaceLink>
          ) : (
            <Link
              {...settingsTarget(place)}
              data-focus-ring="delegated"
              className={cn(rowLinkClassName, className)}
              activeOptions={{ exact: true }}
              aria-current={current ? 'page' : undefined}
            >
              {entry.title}
            </Link>
          )}
          {entry.note ? (
            <span className="text-body-sm text-content-muted">{entry.note}</span>
          ) : null}
        </span>
        {entry.problem ? (
          <span className="flex h-5 shrink-0 items-center self-start">
            <ProblemMark level={entry.problem} />
          </span>
        ) : null}
        {leadsOn ? (
          <Icon name={ChevronRight} size="sm" className="shrink-0 text-content-muted" />
        ) : null}
      </InformationList.Item>
    );
  };

  const groups = [...new Set(entries.map((entry) => entry.group))];

  return (
    <div className="grid gap-4" onKeyDown={moveFocus}>
      {groups.map((group) => (
        <section key={group ?? ''} aria-label={group}>
          {group === undefined ? null : (
            <Typography as="div" variant="section-label" className="px-2 pb-1 text-content-muted">
              {group}
            </Typography>
          )}
          <InformationList className="grid gap-0.5 divide-y-0">
            {entries.filter((entry) => entry.group === group).map(row)}
          </InformationList>
        </section>
      ))}
    </div>
  );
}

/** The list beside the details, in the pane Documents and Notes use. */
export function EntryPane({
  page,
  problems,
  children,
}: {
  page: SettingsListPageId;
  /** What is wrong with the files of the list. */
  problems?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <TreePane
      header={
        <div className={cn(treePaneTextClassName, 'grid gap-1 pt-6 pb-3')}>
          <Typography as="h2" variant="section-title" className="text-content-primary">
            {t(`settings.menu.pages.${page}`)}
          </Typography>
          <p className="m-0 text-body-sm text-content-secondary">
            {t(`settings.menu.listIntros.${page}`)}
          </p>
        </div>
      }
    >
      <div className="px-2 pb-4">
        {problems ? <div className="pb-3">{problems}</div> : null}
        {children}
      </div>
    </TreePane>
  );
}
