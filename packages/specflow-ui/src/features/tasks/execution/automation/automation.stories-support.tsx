import { useMemo } from 'react';
import type {
  Automation,
  AutomationTaskOption,
  SetAutomationRequest,
} from '@nevo/specflow-contracts/automation';
import { ApiError } from '../../../../api';
import type { AppLocale } from '../../../../i18n';
import type {
  ControlCenterPage,
  ControlCenterSource,
} from '../../overview/ControlCenterApp.stories-support';
import {
  SpecificationNowScreen,
  scenarioTasksOf,
  type Scenario,
} from '../now/SpecificationNow.stories-support';
import { SPEC } from '../projections.stories-support';
import type { AutomationApi } from './api';

/** Six of the twelve Tasks of the automation scenarios. */
export const CHOSEN: readonly string[] = ['T-03', 'T-04', 'T-05', 'T-07', 'T-08', 'T-09'];

export function optionsOf(scenario: Scenario, returns = 3): AutomationTaskOption[] {
  const tasks = scenarioTasksOf(scenario);
  const closed = new Set(tasks.filter(({ group }) => group === 'done').map(({ id }) => id));

  return tasks.map(({ id, title, group, dependsOn = [] }) => ({
    taskId: id,
    title,
    ...(group === 'done'
      ? { unavailable: 'closed' as const }
      : group === 'needs-approval'
        ? { unavailable: 'draft' as const }
        : {}),
    waitsFor: dependsOn.filter((dependency) => !closed.has(dependency)),
    returnsToOwner: returns,
  }));
}

export interface AutomationFixture extends Partial<
  Pick<Automation, 'state' | 'pausedBy' | 'missing' | 'needsYou'>
> {
  readonly tasks?: readonly string[];
  readonly standing?: Pick<NonNullable<Automation['standing']>, 'kind' | 'cause' | 'source'>;
}

/** Automation of a scenario as the Runtime would answer it; a change keeps the choice and the state. */
export function automationApiOf(
  scenario: Scenario,
  { state = 'on', tasks = CHOSEN, standing, ...fixture }: AutomationFixture,
  {
    mayChange = true,
    refuse,
  }: { readonly mayChange?: boolean; readonly refuse?: string | undefined } = {},
): AutomationApi & { readonly sent: SetAutomationRequest[] } {
  const all = scenarioTasksOf(scenario);
  const completed = new Set(all.filter(({ group }) => group === 'done').map(({ id }) => id));
  const left = new Set(fixture.needsYou?.map(({ taskId }) => taskId));
  const capabilities = { manage: mayChange };
  const answer = (
    revision: number,
    choice: readonly string[],
    rest: Partial<Automation>,
  ): Automation => ({
    specId: SPEC,
    revision,
    state: 'on',
    tasks: [...choice],
    needsYou: [],
    missing: [],
    queued: all.flatMap(({ id, group, readyStep }) =>
      choice.includes(id) && !left.has(id) && (group === 'ready' || readyStep) ? [id] : [],
    ),
    progress: {
      completed: choice.filter((id) => completed.has(id)).length,
      total: choice.length,
    },
    capabilities,
    ...rest,
  });
  let current = answer(state === 'off' && !standing ? 0 : 4, tasks, {
    state,
    ...fixture,
    ...(standing ? { standing: { number: 7, since: '2026-12-15T11:52:00Z', ...standing } } : {}),
  });
  const sent: SetAutomationRequest[] = [];

  return {
    sent,
    state: () => Promise.resolve(current),
    options: () => Promise.resolve({ specId: SPEC, tasks: optionsOf(scenario) }),
    set: (_specId, input) => {
      sent.push(input);
      if (refuse) {
        return Promise.reject(
          new ApiError({
            kind: 'conflict',
            operation: 'automation.set',
            outcome: 'not-applied',
            retryable: false,
            status: 409,
            code: refuse,
          }),
        );
      }

      current = answer(current.revision + 1, input.tasks, {
        state: input.state,
        ...(input.state === 'paused' ? { pausedBy: 'owner' as const } : {}),
      });

      return Promise.resolve(current);
    },
  };
}

/** The routed Overview or Tasks page of a scenario with automation. */
export function AutomationScreen({
  scenario,
  automation,
  mayChange = true,
  refuse,
  page = 'overview',
  locale = 'en',
  extend,
}: {
  readonly scenario: Scenario;
  readonly automation: AutomationFixture;
  readonly mayChange?: boolean;
  /** The Runtime refuses every change with this code. */
  readonly refuse?: string;
  readonly page?: ControlCenterPage;
  readonly locale?: AppLocale;
  readonly extend?: Partial<ControlCenterSource>;
}) {
  const source = useMemo(
    () => ({
      automation: automationApiOf(scenario, automation, { mayChange, refuse }),
      ...extend,
    }),
    [scenario, automation, mayChange, refuse, extend],
  );

  return <SpecificationNowScreen scenario={scenario} page={page} locale={locale} extend={source} />;
}
