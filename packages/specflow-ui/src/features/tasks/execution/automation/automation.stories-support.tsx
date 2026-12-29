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
  Pick<Automation, 'state' | 'unreadable' | 'pausedBy' | 'starting' | 'missing' | 'needsYou'>
> {
  readonly tasks?: readonly string[];
  readonly standing?: Pick<NonNullable<Automation['standing']>, 'kind' | 'cause' | 'source'>;
}

/**
 * Automation of a scenario as the Runtime would answer it. A change is answered before the look it
 * causes: without queued Tasks, and without a standing once it is on. `readsBeforeLook` reads after it
 * still find that.
 */
export function automationApiOf(
  scenario: Scenario,
  {
    state = 'on',
    tasks = CHOSEN,
    standing = state === 'on' ? { kind: 'running' } : undefined,
    ...fixture
  }: AutomationFixture,
  {
    mayChange = true,
    refuse,
    readsBeforeLook = 0,
    findsTheSame = false,
  }: {
    readonly mayChange?: boolean;
    readonly refuse?: string | undefined;
    readonly readsBeforeLook?: number;
    /** The look after a change ends as the last one did. */
    readonly findsTheSame?: boolean;
  } = {},
): AutomationApi & {
  readonly sent: SetAutomationRequest[];
  /** Somebody else changes the choice, or also pauses it or switches it off. */
  readonly changeMeanwhile: (tasks: readonly string[], state?: 'paused' | 'off') => void;
} {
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
    starts: 0,
    progress: {
      completed: choice.filter((id) => completed.has(id)).length,
      total: choice.length,
    },
    capabilities,
    ...rest,
  });
  const unset = state === 'unreadable' || (state === 'off' && !standing);
  let current = answer(unset ? 0 : 4, tasks, {
    state,
    ...fixture,
    ...(standing ? { standing: { number: 7, since: '2026-12-15T11:52:00Z', ...standing } } : {}),
  });
  const sent: SetAutomationRequest[] = [];
  let looked: Automation | undefined;
  /** The last standing; a look that ends as it did has it again with the next number. */
  let last = current.standing;
  let reads = 0;
  const refusal = (code: string) =>
    Promise.reject(
      new ApiError({
        kind: 'conflict',
        operation: 'automation.set',
        outcome: 'not-applied',
        retryable: false,
        status: 409,
        code,
      }),
    );

  return {
    sent,
    changeMeanwhile: (choice, changedTo) => {
      current = {
        ...current,
        revision: current.revision + 1,
        tasks: [...choice],
        ...(changedTo ? { state: changedTo } : {}),
        ...(changedTo === 'paused' ? { pausedBy: 'owner' as const } : {}),
      };
    },
    state: () => {
      if (looked && reads++ >= readsBeforeLook) {
        current = looked;
        looked = undefined;
      }

      return Promise.resolve(current);
    },
    options: () => Promise.resolve({ specId: SPEC, tasks: optionsOf(scenario) }),
    set: (_specId, input) => {
      sent.push(input);
      if (refuse) {
        return refusal(refuse);
      }

      if (input.expectedRevision !== current.revision) {
        return refusal('WORKFLOW_STATE_CONFLICT');
      }

      const { needsYou, missing, starting } = current;
      last = current.standing ?? last;
      const change = {
        state: input.state,
        ...(input.state === 'paused' ? { pausedBy: 'owner' as const } : {}),
      };
      current = answer(current.revision + 1, input.tasks, {
        ...change,
        needsYou,
        missing,
        queued: [],
        ...(last && input.state !== 'on' ? { standing: last } : {}),
        // A start under way goes on after the pause.
        ...(starting ? { starting } : {}),
      });
      reads = 0;
      looked =
        input.state === 'on'
          ? answer(current.revision, input.tasks, {
              ...change,
              needsYou,
              standing: {
                ...(findsTheSame && last ? last : { kind: 'running' }),
                number: (last?.number ?? 0) + 1,
                since: '2026-12-15T12:00:00Z',
              },
            })
          : undefined;

      return Promise.resolve(current);
    },
  };
}

/** The routed Overview or Tasks page of a scenario with automation. */
export function AutomationScreen({
  scenario,
  automation,
  mayChange = true,
  changedMeanwhile,
  listBehind = false,
  page = 'overview',
  locale = 'en',
  extend,
}: {
  readonly scenario: Scenario;
  readonly automation: AutomationFixture;
  readonly mayChange?: boolean;
  /** Somebody else saved this choice after the page was read. */
  readonly changedMeanwhile?: readonly string[];
  /** The list lacks what that choice added, and cannot be read again after it. */
  readonly listBehind?: boolean;
  readonly page?: ControlCenterPage;
  readonly locale?: AppLocale;
  readonly extend?: Partial<ControlCenterSource>;
}) {
  const source = useMemo(() => {
    const api = automationApiOf(scenario, automation, { mayChange });
    let changed = false;

    return {
      automation: {
        ...api,
        set: (specId: string, input: SetAutomationRequest) => {
          if (changedMeanwhile && !changed) {
            changed = true;
            api.changeMeanwhile(changedMeanwhile);
          }

          return api.set(specId, input);
        },
        options: async (specId: string) => {
          if (listBehind && changed) {
            throw new Error('The tasks cannot be read');
          }

          const { tasks, ...rest } = await api.options(specId);
          const added = listBehind
            ? (changedMeanwhile ?? []).filter(
                (taskId) => !(automation.tasks ?? CHOSEN).includes(taskId),
              )
            : [];

          return { ...rest, tasks: tasks.filter(({ taskId }) => !added.includes(taskId)) };
        },
      },
      ...extend,
    };
  }, [scenario, automation, mayChange, changedMeanwhile, listBehind, extend]);

  return <SpecificationNowScreen scenario={scenario} page={page} locale={locale} extend={source} />;
}
