import { useMemo } from 'react';
import type { AppLocale } from '../../i18n';
import type { Held } from './copy.stories-support';
import {
  FOCUS,
  TASK_QUESTION,
  daySessions,
  seconds,
  type Day,
  type DaySession,
} from './dayData.stories-support';
import {
  attemptSessions,
  SessionsPage,
  SpecOverviewMain,
  TaskScreen,
  TasksPage,
} from './DayScreens.stories-support';
import { scenarioOf, type Scenario } from './fixtures.stories-support';
import { WorkflowStepper } from './WorkflowStepper.stories-support';
import { InProductionShell, openProductionWorkflow } from './ProductionShell.stories-support';

/*
 * PRESENTATION MOCK ONLY: the mock's screens inside the production application (shell, navigation,
 * breadcrumbs, header actions, the Overview's real Secondary). The Workflow panel opens in the
 * production Secondary pane (its own screen with Back on Narrow); only its body is the mock's.
 */

export type MockScreen = 'spec' | 'task' | 'sessions' | 'tasks';

export interface WorkflowPanelMockProps {
  readonly screen?: MockScreen;
  readonly day?: Day;
  /** The Workflow panel's scenario (and the subject's position). */
  readonly scenario: Scenario;
  readonly panel?: boolean;
  readonly held?: Held;
  readonly returnOpen?: boolean;
  readonly detailsOpen?: boolean;
  readonly locale?: AppLocale;
  /** Variant B: the Specification Overview in one column. */
  readonly oneColumn?: boolean;
}

export function WorkflowPanelMock(props: WorkflowPanelMockProps) {
  const scenario = useMemo(
    () => scenarioOf(props.scenario, props.held ? { held: props.held } : {}),
    [props.scenario, props.held],
  );
  const screen: MockScreen = props.screen ?? (scenario.subject === 'task' ? 'task' : 'spec');
  const day = props.day ?? 'ordinary';
  // One story for the navigation and the screen: the subject's own Sessions come from its attempts.
  const before = scenario.subject === 'spec' && scenario.currentId !== 'wait-for-tasks';
  const sessions: readonly DaySession[] = useMemo(() => {
    if (before) {
      return attemptSessions(scenario);
    }

    if (screen !== 'task') {
      return daySessions(day);
    }

    return [
      ...daySessions(day).filter((session) => session.taskKey !== FOCUS.key),
      ...attemptSessions(scenario),
      TASK_QUESTION,
    ].sort((a, b) => seconds(a.ago) - seconds(b.ago));
  }, [before, scenario, screen, day]);
  const content =
    screen === 'task' ? (
      <TaskScreen panel={scenario} onOpenWorkflow={openProductionWorkflow} />
    ) : screen === 'sessions' ? (
      <SessionsPage />
    ) : screen === 'tasks' ? (
      <TasksPage day={day} />
    ) : (
      <SpecOverviewMain day={day} panel={scenario} onOpenWorkflow={openProductionWorkflow} />
    );

  return (
    <InProductionShell
      key={JSON.stringify(props)}
      page={screen === 'spec' ? 'overview' : screen}
      day={day}
      sessions={sessions}
      works={!before}
      locale={props.locale ?? 'en'}
      oneColumn={props.oneColumn ?? false}
      openPanel={props.panel ?? false}
      content={content}
      panel={
        <WorkflowStepper
          scenario={scenario}
          {...(props.returnOpen ? { returnOpen: true } : {})}
          {...(props.detailsOpen ? { detailsOpen: true } : {})}
        />
      }
    />
  );
}
