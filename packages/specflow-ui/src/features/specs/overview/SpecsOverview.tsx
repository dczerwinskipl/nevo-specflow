import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  InlineNote,
  SegmentedControl,
  TextInput,
  Typography,
  cn,
  useInitialAppearance,
} from '@nevo/ui';

import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import { ViewPageTitle } from '../../../app/navigation/ApplicationLocation';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import type {
  SpecPullRequest,
  SpecsCollection,
  SpecsOverviewState,
  CurrentSpecTarget,
} from './model';
import { SpecsOverviewCollection } from './SpecsOverviewCollection';
import { SpecsOverviewEmpty } from './SpecsOverviewEmpty';
import { SpecsOverviewHeader } from './SpecsOverviewHeader';
import { SpecsOverviewNotice } from './SpecsOverviewNotice';
import { collectionTitleTrackMaxWidth } from '../../../shared/operational-list';
import { overviewCapabilities } from './presentation';
import { filterSpecsOverview, isSearchable } from './search/search';
import { useCollectionSearch } from './search/useCollectionSearch';
import type { Message } from '../../../i18n/message';

export interface SpecsOverviewProps {
  readonly state: SpecsOverviewState;
  readonly onCollectionChange: (collection: SpecsCollection) => void;
  readonly onRefresh: () => void;
  readonly onOpenTarget?: (target: CurrentSpecTarget) => void;
  readonly onCreate?: () => void;
  /** Create is offered but cannot be used yet (for example the Runtime mode is still unknown). */
  readonly createDisabled?: boolean;
  /** First-run availability read by the route; absent when creation has no known blocker. */
  readonly creationPrerequisite?: Message;
  readonly creationRefreshing?: boolean;
  readonly onRefreshCreation?: () => void;
  /**
   * Background operations above the list (the operations panel). The host builds it from API data
   * and decides which collections show it; it renders nothing while it has nothing to say.
   */
  readonly operationsPanel?: ReactNode;
  /** The pull requests of the current Specifications that have one, by Specification id. */
  readonly pullRequests?: ReadonlyMap<string, SpecPullRequest>;
  readonly sample?: boolean;
  readonly specificationHref?: (specId: string) => string;
  readonly renderSpecificationLink?: (
    specId: string,
    children: ReactNode,
    ariaLabel: string,
  ) => ReactNode;
}

export function SpecsOverview({
  state,
  onCollectionChange,
  onRefresh,
  onOpenTarget,
  onCreate,
  createDisabled = false,
  creationPrerequisite,
  creationRefreshing,
  onRefreshCreation,
  operationsPanel,
  pullRequests,
  sample = false,
  specificationHref,
  renderSpecificationLink,
}: SpecsOverviewProps) {
  const { t } = useTranslation();
  const workspaceLabels = useWorkspaceLabels(t('specifications.title'));
  const search = useCollectionSearch(state.collection);
  const projection =
    state.projection?.collection === state.collection ? state.projection : undefined;
  // Decided from the whole collection so that typing in the search does not change the layout.
  const capabilities = projection ? overviewCapabilities(projection) : undefined;
  const visible = projection
    ? filterSpecsOverview(projection, search.term, pullRequests)
    : undefined;
  const busy = state.loading || state.refreshing;
  const appearance = useInitialAppearance(state.collection, state.loading, Boolean(projection));
  const empty = Boolean(visible && !visible.items.length && !state.loading);
  // An empty current collection offers New specification as its one primary action: the header
  // does not repeat it then (it stays for a list with rows, a search and the archive).
  const emptyOffersCreate =
    empty && Boolean(onCreate) && state.collection === 'current' && !search.term;

  return (
    <AppWorkspace labels={workspaceLabels} split="primary" fit="bounded">
      <AppWorkspace.Primary
        header={
          <SpecsOverviewHeader
            refreshing={state.refreshing}
            busy={busy}
            onCreate={emptyOffersCreate ? undefined : onCreate}
            createDisabled={createDisabled}
            onRefresh={onRefresh}
          />
        }
      >
        {/* The page fills the Focused frame (`fit="bounded"`): the rows span it and their bounded
            tracks (`CollectionColumns`) keep the values together; the search field and notices stay
            as wide as the title track. */}
        <AppContent className="w-full">
          {/* A flex column down to the list, so an empty collection can centre in the free height. */}
          <AppWorkspaceBody
            scroll="area"
            padding="page"
            contentClassName="flex min-h-full flex-col"
          >
            <AppContentContainer align="start" className="flex flex-1 flex-col gap-4" size="full">
              {/* The application header names the screen with its icon at every width
                  (`ApplicationLocationIdentity`), so the page heading stays for assistive technology
                  and focus only instead of repeating "Specifications" right under it. */}
              <ViewPageTitle className="sr-only">{t('specifications.title')}</ViewPageTitle>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <SegmentedControl
                  aria-label={t('specifications.collection')}
                  value={state.collection}
                  onValueChange={(value) => onCollectionChange(value as SpecsCollection)}
                >
                  <SegmentedControl.Item value="current">
                    {t('specifications.current')}
                  </SegmentedControl.Item>
                  <SegmentedControl.Item value="archive">
                    {t('specifications.archive')}
                  </SegmentedControl.Item>
                </SegmentedControl>
                {sample ? (
                  <Typography className="text-content-muted" variant="body-sm">
                    {t('specifications.sample')}
                  </Typography>
                ) : null}
              </div>
              {sample && !specificationHref && !renderSpecificationLink ? (
                <Typography className="text-content-secondary" variant="body-sm">
                  {t('specifications.previewDescription')}
                </Typography>
              ) : null}
              {isSearchable(state.collection, search.term, projection) ? (
                <TextInput
                  aria-label={t('specifications.search')}
                  placeholder={t('specifications.search')}
                  value={search.term}
                  onChange={(event) => search.setTerm(event.target.value)}
                  className={cn('w-full', collectionTitleTrackMaxWidth)}
                />
              ) : null}
              {state.error ? (
                <SpecsOverviewNotice
                  hasRows={Boolean(projection)}
                  busy={busy}
                  {...(state.errorCause ? { cause: state.errorCause } : {})}
                  onRetry={onRefresh}
                />
              ) : null}
              {projection?.closingsUnreadable ? (
                <InlineNote tone="attention" announce="status">
                  {t('specifications.closingsUnreadable')}
                </InlineNote>
              ) : null}
              {operationsPanel}
              <div ref={appearance} className="flex min-w-0 flex-1 flex-col">
                {state.loading || state.paused ? (
                  <LoadingPresentation
                    shape="overview"
                    label={t('specifications.loading')}
                    fetching={!state.paused}
                  />
                ) : null}
                {visible && !state.loading ? (
                  <SpecsOverviewCollection
                    projection={visible}
                    pullRequests={pullRequests}
                    capabilities={capabilities}
                    searching={search.term.trim().length > 0}
                    onOpenTarget={onOpenTarget}
                    specificationHref={specificationHref}
                    renderSpecificationLink={renderSpecificationLink}
                  />
                ) : null}
                {empty ? (
                  <SpecsOverviewEmpty
                    collection={state.collection}
                    searching={Boolean(search.term)}
                    onClearSearch={search.clear}
                    onCreate={onCreate}
                    createDisabled={createDisabled}
                    creationPrerequisite={creationPrerequisite}
                    creationRefreshing={creationRefreshing}
                    onRefreshCreation={onRefreshCreation}
                  />
                ) : null}
              </div>
            </AppContentContainer>
          </AppWorkspaceBody>
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}
