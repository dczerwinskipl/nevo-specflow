import type { ActionReason } from '@nevo/specflow-contracts/documents';
import type { TaskDocumentTree } from '@nevo/specflow-contracts/tasks';
import type { DocumentRelation } from '@nevo/specflow-contracts/workflow';
import { message, type Message } from '../../../../i18n/message';
import { reasonFragment, reasonRemedy } from '../../../documents';

type TaskDocument = TaskDocumentTree['documents'][number];

/** What the row offers for "Use as scope" (accept the initial content as it is). */
export type UseAsScope =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'offered' }
  /** Known before the press: said in place, with what to do. */
  | {
      readonly kind: 'unavailable';
      readonly reason: ActionReason;
      readonly note: Message;
      readonly remedy?: Message;
    };

export interface TaskScopeRowModel {
  /** `task.md` holds only the initial content SpecFlow wrote. */
  readonly baseline: boolean;
  /** The pencil: false where the Task's documents cannot be saved (the read-only note says why). */
  readonly editable: boolean;
  /** Beside the label: the file name, or "Initial content only" with what needs it. */
  readonly state: Message | string;
  readonly tone: 'muted' | 'secondary' | 'attention';
  readonly useAsScope: UseAsScope;
}

/**
 * The Task scope row from the Task's document tree and how a workflow uses `task.md` now. While it
 * holds only its initial content the row says so and, when a gate needs it, for which step ("Initial
 * content only · needed for Break the solution down", attention while that gate refuses what its run
 * waits for now). "Use as scope" is offered on every such `task.md`, gate or not, where accepting
 * it is available; a known reason it is not (an agent's uncommitted work, the Git policy) is said
 * before the press. `busy` is transient and does not withdraw it (a refusal after the press says
 * so). Where the documents cannot be saved at all (archived) the row's read-only note says why and
 * nothing is offered.
 */
export function taskScopeRowModel(
  tree: Pick<TaskDocumentTree, 'capabilities'>,
  document: TaskDocument & { readonly file: NonNullable<TaskDocument['file']> },
  relation: DocumentRelation | undefined,
): TaskScopeRowModel {
  const baseline = document.contentState === 'baseline';
  const editable = tree.capabilities.save && document.file.editable;
  if (!baseline) {
    return {
      baseline,
      editable,
      state: document.path.split('/').at(-1) ?? document.path,
      tone: 'muted',
      useAsScope: { kind: 'hidden' },
    };
  }

  const needed =
    relation?.relation === 'needed-to-finish'
      ? 'taskAuthoring.scope.neededToFinish'
      : relation?.relation === 'needed-to-start'
        ? 'taskAuthoring.scope.neededToStart'
        : undefined;

  return {
    baseline,
    editable,
    state:
      needed && relation
        ? message(needed, { step: relation.step.title || relation.step.id })
        : message('documents.state.initialContent'),
    tone: needed && relation ? (relation.blocksNow ? 'attention' : 'secondary') : 'muted',
    useAsScope: editable ? acceptOffer(document.actions?.acceptInitial) : { kind: 'hidden' },
  };
}

function acceptOffer(action: NonNullable<TaskDocument['actions']>['acceptInitial'] | undefined) {
  // Absent: the source cannot tell (the demo Runtime records no initial content).
  if (!action) {
    return { kind: 'hidden' } as const;
  }

  if (action.available || action.reason === 'busy' || action.reason === undefined) {
    return { kind: 'offered' } as const;
  }

  if (action.reason === 'archived') {
    return { kind: 'hidden' } as const;
  }

  const remedy = reasonRemedy(action.reason);

  return {
    kind: 'unavailable',
    reason: action.reason,
    note: message('taskAuthoring.scope.useUnavailable', { reason: reasonFragment(action.reason) }),
    ...(remedy ? { remedy } : {}),
  } as const;
}
