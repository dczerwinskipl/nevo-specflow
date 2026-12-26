import type { AttentionItem } from '../../specs/read-model';
import { message, type Message } from '../../../i18n/message';

type ActionCode = NonNullable<AttentionItem['action']>;
type WithoutFlow =
  'answer-session' | 'open-project-settings' | 'configure-archetype' | 'carry-out-decision';
/** An action an Overview flow takes (it has a button and a label). */
export type FlowAction = Exclude<ActionCode, WithoutFlow>;

/**
 * The actions no Overview flow takes yet: a Session's item belongs to the Sessions owner, project
 * settings and archetype configuration have no UI, and a decided request has its own row in Now. Their item offers no button; its reason says
 * what is needed.
 */
const WITHOUT_FLOW: ReadonlySet<ActionCode> = new Set<WithoutFlow>([
  'answer-session',
  'open-project-settings',
  'configure-archetype',
  'carry-out-decision',
]);

/** Whether the Overview offers a flow for the action (a button). */
export function attentionActionHasFlow(code: ActionCode): code is FlowAction {
  return !WITHOUT_FLOW.has(code);
}

/** An action's label, one wording: "Start Review the breakdown" for a named step, "Resume". */
export function attentionActionLabel(code: FlowAction, item: AttentionItem): Message {
  return code === 'start-step' && item.stepTitle
    ? message('taskOverview.attention.startNamed', { step: item.stepTitle })
    : message(`taskOverview.attention.action.${code}`);
}

/** Tasks by title (a list the message joins in the reader's language); the key only without one. */
function namedTasks(
  ids: readonly string[],
  titles: Readonly<Record<string, string>> | undefined,
): readonly string[] {
  return ids.map((id) => titles?.[id] ?? id);
}

/**
 * The reason of an item, worded from its facts and the titles of the Tasks it names; undefined
 * where the Engine's `message` (the CLI's English, with Task keys) stays the reason.
 */
export function attentionReason(
  item: AttentionItem,
  titles: Readonly<Record<string, string>> | undefined,
): Message | undefined {
  switch (item.code) {
    case 'on-hold-blocking': {
      const held = item.blocks && 'taskIds' in item.blocks ? item.blocks.taskIds : [];
      const finish = item.blocks?.finish !== undefined;
      if (held.length === 0 && !finish) {
        return undefined;
      }

      const step = item.stepTitle;

      return held.length > 0 && finish
        ? message('taskOverview.attention.reason.holdsTasksAndFinish', {
            tasks: namedTasks(held, titles),
            step: step ?? message('taskOverview.attention.reason.theStep'),
          })
        : held.length > 0
          ? message('taskOverview.attention.reason.holdsTasks', { tasks: namedTasks(held, titles) })
          : message('taskOverview.attention.reason.holdsFinish', {
              step: step ?? message('taskOverview.attention.reason.theStep'),
            });
    }

    case 'dependency-unsatisfiable': {
      const broken = item.brokenTaskIds ?? [];
      if (broken.length > 0) {
        return message('taskOverview.attention.reason.dependsOnBroken', {
          tasks: namedTasks(broken, titles),
        });
      }

      return item.taskIds && item.taskIds.length > 0
        ? message('taskOverview.attention.reason.dependsOnEnded', {
            tasks: namedTasks(item.taskIds, titles),
          })
        : undefined;
    }

    case 'task-escalated':
      return item.taskIds && item.taskIds.length > 0
        ? message('taskOverview.attention.reason.escalated', {
            tasks: namedTasks(item.taskIds, titles),
          })
        : undefined;
    case 'task-broken':
      return message('taskOverview.attention.reason.broken');
    // The Runtime's item for an agent attempt that stopped without a result (on its Task), or waits
    // for the owner's answer in its Session.
    case 'attempt-interrupted':
      return message(
        item.action === 'answer-session'
          ? 'taskOverview.attention.reason.awaitsAnswer'
          : 'taskOverview.attention.reason.interrupted',
      );
    // The agent's process may still run: the owner checks its outcome on the Task, or, for the
    // Specification's own attempt (no Task), in its Session.
    case 'attempt-outcome-unknown':
      return message(
        item.kind === 'specification'
          ? 'taskOverview.attention.reason.outcomeUnknownSpecification'
          : 'taskOverview.attention.reason.outcomeUnknown',
      );
    // A Session that waits for the owner's input (an agent's question among them), named by its
    // title: the Sessions owner's sentence is English and names nothing.
    case 'session-input':
      return message('taskOverview.attention.reason.sessionInput', { session: item.title });
    case 'wait-transition-missing':
      return message('workflowExecution.now.waitTransitionMissing');
    case 'wait-ready-to-settle':
      return message('workflowExecution.now.waitReadyToSettle');
    // Open notes nobody accounted for hold the completion: one row for all of them.
    case 'notes-open':
      return message('taskOverview.attention.reason.notesOpen', {
        count: item.notes?.length ?? 1,
      });
    // Note files that do not read back: one row for all of them; the Notes page names each file.
    case 'notes-unreadable':
      return message('taskOverview.attention.reason.notesUnreadable', {
        count: unreadableNotes(item),
      });
    // Decision requests (#328 S2): one row per Specification, titled by the first request.
    case 'decision-required': {
      const more = (item.notes?.length ?? 1) - 1;

      return more > 0
        ? message('taskOverview.attention.reason.decisionRequiredMore', { count: more })
        : message('taskOverview.attention.reason.decisionRequired');
    }

    case 'decision-unexecuted':
      return message('taskOverview.attention.reason.decisionUnexecuted');
    // Findings that repeat (ADR 0040): the first pattern and how many more there are; its action
    // opens their list, where each finding has its own reason.
    case 'findings-repeat':
      return findingsRepeatReason(item);

    default:
      return undefined;
  }
}

/** How many notes the files of a `notes-unreadable` item belong to. */
const unreadableNotes = (item: AttentionItem): number =>
  new Set(item.noteFiles?.map((file) => file.noteId)).size || 1;

type FindingSignal = NonNullable<AttentionItem['findingSignals']>[number];

/** How often the work was sent back, and what the reviews still say about it. */
export function returnedReason(
  { kind, action }: Pick<AttentionItem, 'kind' | 'action'>,
  { findings, rounds }: Pick<FindingSignal, 'findings' | 'rounds'>,
): Message {
  const returned = message(
    kind === 'task'
      ? 'taskOverview.attention.reason.taskReturned'
      : 'taskOverview.attention.reason.workReturned',
    { count: rounds },
  );

  return action === 'view-result'
    ? message('taskOverview.attention.reason.returnedNoFindings', { returned })
    : findings.length > 0
      ? message('taskOverview.attention.reason.returnedUnresolved', {
          returned,
          count: findings.length,
        })
      : returned;
}

type RepeatingFindings = Pick<AttentionItem, 'kind' | 'action' | 'findingSignals'>;

/** The first pattern of a `findings-repeat` item; undefined without one. */
export function findingsRepeatReason(item: RepeatingFindings): Message | undefined {
  const [signal, ...more] = item.findingSignals ?? [];
  if (!signal) {
    return undefined;
  }

  const reason = findingSignalReason(signal, item);

  // How often the work was sent back is the whole message; the list has the rest.
  return more.length > 0 && signal.kind !== 'returned-repeatedly'
    ? message('taskOverview.attention.reason.findingsMore', { reason, count: more.length })
    : reason;
}

/** What repeats in the findings of a run. */
function findingSignalReason(signal: FindingSignal, item: RepeatingFindings): Message {
  const { kind, findings, rounds, place } = signal;
  switch (kind) {
    case 'still-open-after-fixes':
      return message('taskOverview.attention.reason.findingStillOpen', { findings, count: rounds });
    case 'same-place':
      return message('taskOverview.attention.reason.findingsSamePlace', {
        count: rounds,
        place: place ?? '',
      });
    case 'no-progress':
      return message('taskOverview.attention.reason.findingsNoProgress', {
        findings,
        count: rounds,
      });
    case 'returned-repeatedly':
      return returnedReason(item, signal);
  }
}

/**
 * The title of an item about several things: `tasks-stuck` states the intervention ("Resolve 2
 * blocking tasks"), `notes-open` how many notes nobody accounted for ("2 unaccounted notes"),
 * `notes-unreadable` how many notes cannot be read.
 */
export function attentionCountTitle(item: AttentionItem): Message | undefined {
  if (item.code === 'notes-open' && item.notes?.length) {
    return message('taskOverview.attention.notesOpenTitle', { count: item.notes.length });
  }

  if (item.code === 'notes-unreadable') {
    return message('agentNotes.unreadable.title', { count: unreadableNotes(item) });
  }

  return item.code === 'tasks-stuck' && (item.taskIds?.length ?? 0) > 0
    ? message('taskOverview.attention.stuckTitle', { count: item.taskIds!.length })
    : undefined;
}

/**
 * What a Specifications list row leads with for the item the Overview lists first, in the
 * Overview's words: its counted title ("Resolve 2 blocking tasks", "2 unaccounted notes"), else the item's
 * action ("Start Review the breakdown", for a Task with its title: "Resume · API"), else its reason.
 */
export function attentionHeadline(
  item: AttentionItem,
  titles: Readonly<Record<string, string>> | undefined,
): Message | string {
  const counted = attentionCountTitle(item);
  if (counted) {
    return counted;
  }

  const code = item.action && attentionActionHasFlow(item.action) ? item.action : undefined;
  if (code) {
    const action = attentionActionLabel(code, item);

    return item.kind === 'task'
      ? message('specifications.summary.attentionOnTask', { action, task: item.title })
      : action;
  }

  return attentionReason(item, titles) ?? item.reason;
}
