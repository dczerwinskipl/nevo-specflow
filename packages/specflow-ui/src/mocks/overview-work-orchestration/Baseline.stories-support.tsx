import { useMemo } from 'react';
import type { TaskListResponse } from '@nevo/specflow-contracts/specs/workspace';
import type { AppLocale } from '../../i18n';
import { RoutedSpecificationApp } from '../../features/tasks/overview/ControlCenterApp.stories-support';
import { createFixtureAgentNotesApi } from '../../features/notes/page/noteEntries.stories-support';
import {
  notesOf,
  SPEC_ID,
  progressOf,
  specProjectionOf,
  taskGroupsOf,
  workspaceOf,
  type SpecScenario,
} from './fixtures.stories-support';

/*
 * The current production Specification Overview (routed app, real WorkView and sections) over the
 * mock's fixture: the comparison baseline for variant A. Nothing here is changed.
 */
export function BaselineOverview({
  scenario = 'default',
  locale = 'en',
}: {
  readonly scenario?: SpecScenario;
  readonly locale?: AppLocale;
}) {
  const source = useMemo(
    () => ({
      workspace: () => workspaceOf(scenario),
      projection: () => specProjectionOf(scenario),
      taskList: (): TaskListResponse => ({
        specId: SPEC_ID,
        groups: taskGroupsOf(scenario).map((group) => ({
          id: group.id,
          name: group.name,
          summary: group.summary,
          collapsed: group.id === 'done',
          tasks: [...group.entries],
        })),
        progress: progressOf(scenario),
        attention: [],
      }),
      notes: createFixtureAgentNotesApi(notesOf(scenario)),
    }),
    [scenario],
  );

  return (
    <RoutedSpecificationApp
      source={source}
      page="overview"
      locale={locale}
      path={`/specs/${SPEC_ID}`}
    />
  );
}
