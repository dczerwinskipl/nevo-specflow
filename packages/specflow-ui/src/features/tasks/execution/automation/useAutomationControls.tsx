import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Drawer } from '@nevo/ui';
import type { Automation } from '@nevo/specflow-contracts/automation';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { gitOperationHolding, useCheckoutGitState } from '../../../git/read-model';
import type { AttentionItem } from '../../../specs/read-model';
import { GitOperationLine } from '../../../git';
import { openTasksText } from '../presentation';
import { refusedTasks, workflowRefusalKey, workflowRefusalOf } from '../refusal';
import { AutomationPanel } from './AutomationPanel';
import type { AutomationInNow } from './AutomationRow';
import {
  agentWorksOn,
  hasFinished,
  needsOwnerOf,
  ownStartsOf,
  startsItselfOf,
} from './automationModel';
import {
  automationRowCommands,
  automationRowView,
  type AutomationLook,
  type AutomationSituation,
} from './presentation';
import { useAutomation, useAutomationOptions, type AutomationChange } from './useAutomation';
import { useAutomationTaskFacts } from './useAutomationTaskFacts';

export interface AutomationContext {
  readonly specId: string;
  /** A current Specification with a workflow. */
  readonly enabled: boolean;
  /** The Specification waits for its Tasks; else the title of the step it stands at. */
  readonly waiting: boolean;
  readonly step?: string | undefined;
  readonly activeWorks: readonly ActiveWork[];
  /** What needs attention, where the page shows the Tasks that wait for the owner. */
  readonly attention?: readonly AttentionItem[] | undefined;
  /** A decision request that is still open. */
  readonly request?: { readonly title: string; readonly onOpen: () => void } | undefined;
  readonly onOpenTask: (taskId: string) => void;
  /** The changes made; absent without Git. */
  readonly onReviewChanges?: (() => void) | undefined;
}

export interface AutomationControls {
  readonly automation: Automation | undefined;
  /** The Tasks it starts itself. */
  readonly queued: ReadonlySet<string>;
  /** Its row; absent while it is off and has nothing to say. */
  readonly row?: AutomationInNow | undefined;
  readonly look?: AutomationLook | undefined;
  /** Opens the panel; absent for who may not change automation, and where it cannot start. */
  readonly open?: (() => void) | undefined;
  /** The panel, rendered once by the page. */
  readonly panel: ReactNode;
}

/** Automation of a Specification as one page shows it: the row, the way to the panel, the panel. */
export function useAutomationControls({
  specId,
  enabled,
  waiting,
  step,
  activeWorks,
  attention,
  request,
  onOpenTask,
  onReviewChanges,
}: AutomationContext): AutomationControls {
  const { t } = useTranslation();
  const { automation, change, seenInConflict } = useAutomation(specId, enabled);
  // `opened` counts the openings: each starts from the choice as it is then.
  const [panel, setPanel] = useState<{
    readonly open: boolean;
    readonly opened: number;
    readonly missing: readonly string[];
  }>({ open: false, opened: 0, missing: [] });
  const namesTasks =
    automation !== undefined &&
    (hasFinished(automation) ||
      (automation.state === 'on' && automation.standing?.kind === 'cannot-go-on'));
  const options = useAutomationOptions(specId, automation, enabled && (panel.open || namesTasks));
  const factsOf = useAutomationTaskFacts(specId, activeWorks, enabled && panel.open);
  // The Runtime starts nothing then, so it takes no change of automation that asks for a start.
  const git = useCheckoutGitState(specId, {
    onlyDuringOperation: true,
    enabled: enabled && automation?.capabilities.manage === true,
  });
  const operation = gitOperationHolding(git.state, 'runWithAgent');

  if (!automation) {
    return { automation, queued: startsItselfOf(undefined), panel: null };
  }

  const mayChange = automation.capabilities.manage;
  const ownStarts = ownStartsOf(automation);
  const inRows = attention ? needsOwnerOf(attention, automation) : undefined;
  const situation: AutomationSituation = {
    automation,
    options: options.current,
    agentWorks: activeWorks.some(
      (work) => automation.tasks.includes(work.taskId) && agentWorksOn(work),
    ),
    requestOpen: request !== undefined,
    waiting,
    step,
    ownStart:
      automation.needsYou.length === 1 &&
      automation.needsYou.every(({ taskId }) => ownStarts.has(taskId) && inRows?.has(taskId)),
    startsHeld: operation !== undefined,
  };
  const view = automationRowView(t, situation);
  const send = (input: AutomationChange, onDone?: (changed: Automation) => void) =>
    change.mutate(input, onDone ? { onSuccess: onDone } : {});
  const setOpen = (open: boolean, missing: readonly string[] = []) => {
    change.reset();
    setPanel((before) =>
      open ? { open, opened: before.opened + 1, missing } : { ...before, open },
    );
  };

  const refusal = change.isError ? workflowRefusalOf(change.error) : undefined;
  // What a Git operation refused is said in place of the action while it lasts, once it was read.
  const failure =
    !refusal || (refusal.gitOperation && (operation || !git.isError))
      ? undefined
      : refusal.code === 'WORKFLOW_STATE_CONFLICT'
        ? t(panel.open && seenInConflict ? 'automation.conflict' : 'automation.conflictInRow')
        : t(workflowRefusalKey(refusal), { tasks: openTasksText(t, refusedTasks(refusal)) });
  const { tasks } = automation;
  const commands = mayChange
    ? automationRowCommands(
        t,
        situation,
        {
          pause: () => send({ state: 'paused', tasks }),
          resume: () => send({ state: 'on', tasks }),
          off: () => send({ state: 'off', tasks }),
          dismiss: () => send({ state: 'off', tasks: [] }),
          add: (taskId) => send({ state: 'on', tasks: [...tasks, taskId] }),
          choose: (missing) => setOpen(true, missing),
          openTask: onOpenTask,
          reviewChanges: onReviewChanges,
        },
        change.isPending,
      )
    : { commands: [], leads: false };
  // Away from the Tasks there is nothing to switch on; a choice in use can still change.
  const offers =
    mayChange &&
    automation.unreadable !== 'read-failed' &&
    (waiting || automation.state === 'on' || automation.pausedBy === 'owner');

  return {
    automation,
    queued: startsItselfOf(automation),
    ...(view
      ? {
          look: view.look,
          row: { view, commands, ...(failure && !panel.open ? { failure } : {}) },
        }
      : {}),
    ...(offers ? { open: () => setOpen(true) } : {}),
    panel: mayChange ? (
      <Drawer open={panel.open} onOpenChange={(open) => (open ? undefined : setOpen(false))}>
        {panel.open ? (
          <AutomationPanel
            key={panel.opened}
            automation={automation}
            options={
              options.isFetching && !options.isFetchedAfterMount
                ? undefined
                : (options.data?.tasks ?? (options.isError ? 'failed' : undefined))
            }
            onRetry={() => void options.refetch()}
            missing={panel.missing}
            factsOf={factsOf}
            state={
              view && automation.state !== 'off'
                ? // What it misses is ticked and marked in the list, and here is where to choose again.
                  [
                    view.title,
                    ...(view.look === 'cannot-go-on' || view.look === 'unreadable'
                      ? []
                      : view.facts.slice(0, 1)),
                  ].join(' · ')
                : undefined
            }
            request={request}
            listedAt={options.data?.revision ?? 0}
            rereading={options.isFetching}
            busy={change.isPending}
            failure={failure}
            gitOperation={
              operation ? (
                <GitOperationLine
                  specId={specId}
                  operation={operation}
                  size="md"
                  className="max-lg:w-full"
                />
              ) : undefined
            }
            seenInConflict={seenInConflict}
            onChange={send}
            onOpenTask={(taskId) => {
              setOpen(false);
              onOpenTask(taskId);
            }}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </Drawer>
    ) : null,
  };
}
