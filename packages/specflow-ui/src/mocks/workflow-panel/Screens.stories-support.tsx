import { useMemo, useState } from 'react';
import {
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import type { AppLocale } from '../../i18n';
import { productIcons } from '../../shared/product-icons';
import { MockApp } from '../overview-work-orchestration/MockApp.stories-support';
import { useCopy, type Held } from './copy.stories-support';
import { FOCUS, useDayCopy, type Day } from './dayData.stories-support';
import { SessionsPage, SpecOverview, TaskScreen } from './DayScreens.stories-support';
import { scenarioOf, type Scenario } from './fixtures.stories-support';
import { WorkflowStepper } from './WorkflowStepper.stories-support';

/*
 * PRESENTATION MOCK ONLY: the routed frame of the mock screens. The Workflow panel is the
 * Secondary on split layouts and its own screen with Back on Narrow (stand-in for the stacked
 * Secondary push).
 */

export type MockScreen = 'spec' | 'task' | 'sessions';

export interface WorkflowPanelMockProps {
  readonly screen?: MockScreen;
  readonly day?: Day;
  /** The Workflow panel's scenario (and the subject's position). */
  readonly scenario: Scenario;
  readonly panel?: boolean;
  readonly held?: Held;
  /** Specification: render what the definition read (G3) would add for other steps. */
  readonly definition?: boolean;
  readonly returnOpen?: boolean;
  readonly detailsOpen?: boolean;
  readonly locale?: AppLocale;
}

function Screen(props: WorkflowPanelMockProps) {
  const copy = useCopy();
  const d = useDayCopy();
  const scenario = useMemo(
    () =>
      scenarioOf(props.scenario, {
        ...(props.held ? { held: props.held } : {}),
        ...(props.definition ? { definition: true } : {}),
      }),
    [props.scenario, props.held, props.definition],
  );
  const screen: MockScreen = props.screen ?? (scenario.subject === 'task' ? 'task' : 'spec');
  const [open, setOpen] = useState(props.panel ?? false);
  const { supportsSplit } = useWorkspaceCapabilities();
  const panelScreen = !supportsSplit && open;
  const headerTitle =
    screen === 'task' ? FOCUS.key.toUpperCase() : screen === 'sessions' ? d.sessions : d.overview;
  const panel = (
    <WorkflowStepper
      scenario={scenario}
      {...(props.returnOpen ? { returnOpen: true } : {})}
      {...(props.detailsOpen ? { detailsOpen: true } : {})}
    />
  );

  return (
    <AppWorkspaceProvider scopeKey={`workflow-panel-mock-${screen}`}>
      <AppWorkspace
        split="primary"
        fit="available"
        labels={{ backToPrimary: copy.backTo(headerTitle), closeSecondary: 'Close' }}
      >
        <AppWorkspace.Primary
          {...(panelScreen
            ? {
                back: {
                  label: copy.backTo(screen === 'task' ? scenario.subjectTitle : d.overview),
                  onBack: () => setOpen(false),
                },
              }
            : {})}
          header={
            <WorkspaceHeader
              title={panelScreen ? copy.panelTitle : headerTitle}
              as="span"
              icon={
                panelScreen
                  ? productIcons.workflowStep
                  : screen === 'task'
                    ? productIcons.task.item
                    : screen === 'sessions'
                      ? productIcons.session.collection
                      : productIcons.overview
              }
              labels={{ moreActions: 'More actions' }}
            />
          }
        >
          <AppContent className="w-full">
            {panelScreen ? (
              <AppWorkspaceBody padding="none" scroll="area">
                {panel}
              </AppWorkspaceBody>
            ) : (
              <AppWorkspaceBody scroll="area" contentClassName="py-6">
                <AppContentContainer align="start" size="full">
                  {screen === 'task' ? (
                    <TaskScreen panel={scenario} onOpenWorkflow={() => setOpen(true)} />
                  ) : screen === 'sessions' ? (
                    <SessionsPage />
                  ) : (
                    <SpecOverview
                      day={props.day ?? 'ordinary'}
                      panel={scenario}
                      onOpenWorkflow={() => setOpen(true)}
                    />
                  )}
                </AppContentContainer>
              </AppWorkspaceBody>
            )}
          </AppContent>
        </AppWorkspace.Primary>
        <AppWorkspace.Secondary
          open={open && supportsSplit}
          onOpenChange={(next) => !next && setOpen(false)}
          header={
            <WorkspaceHeader as="h2" title={copy.panelTitle} icon={productIcons.workflowStep} />
          }
        >
          <AppContent>
            <AppWorkspaceBody padding="none" scroll="area">
              {panel}
            </AppWorkspaceBody>
          </AppContent>
        </AppWorkspace.Secondary>
      </AppWorkspace>
    </AppWorkspaceProvider>
  );
}

const services = { scenario: 'default' as const };

export function WorkflowPanelMock(props: WorkflowPanelMockProps) {
  const screen = props.screen ?? (props.scenario.startsWith('task') ? 'task' : 'spec');

  return (
    <MockApp
      services={services}
      locale={props.locale ?? 'en'}
      nav={screen === 'task' ? 'tasks' : screen === 'sessions' ? 'sessions' : 'overview'}
      specTitle="Single sign-on"
    >
      {() => <Screen key={JSON.stringify(props)} {...props} />}
    </MockApp>
  );
}
