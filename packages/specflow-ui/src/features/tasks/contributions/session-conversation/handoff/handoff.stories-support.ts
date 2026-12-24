import type { WorkflowActor, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { HandoffInput } from './deriveHandoff';

/*
 * The hand-off record's states (workflow-execution.md, "The hand-off record"; numbered 1 to 18 here) and commit row variants (§11.2,
 * C1 to C5) as the subject's workflow history has them: the facts `deriveHandoff` reads. Shared by
 * its table test and the record's gallery story.
 */

type HistoryItem = WorkflowHistory['items'][number];
type AttemptItem = Extract<HistoryItem, { kind: 'attempt' }>;
type Commit = NonNullable<AttemptItem['agent']>['work']['commit'];

export const HANDOFF_SHA = '37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7';
/** The Session the record is shown in: the one Implementation 2 ran in. */
export const HANDOFF_SESSION = 's-implementation-2';
const TASK = 't-02';

const agent = (sessionId: string): WorkflowActor => ({
  class: 'agent',
  details: {
    archetype: 'reviewer',
    provider: 'claude',
    providerTitle: 'Claude',
    model: 'claude-opus-5-5',
    modelTitle: 'Opus 5.5',
    sessionId,
  },
});
const person = (actorId: string): WorkflowActor => ({
  class: 'human',
  details: { actorId, trust: 'local' },
});

const committed: Commit = { state: 'committed', sha: HANDOFF_SHA };

/** Implementation 2, run by this Session's agent, with the commit it left. */
function implementation(over: Partial<AttemptItem> = {}, commit: Commit = committed): AttemptItem {
  return {
    kind: 'attempt',
    sequence: 2,
    step: 'implement',
    stepTitle: 'Implementation',
    attempt: 2,
    startedAt: '2026-12-16T08:00:00Z',
    endedAt: '2026-12-16T09:00:00Z',
    actor: agent(HANDOFF_SESSION),
    agent: {
      attemptId: 'a-implement-2',
      provider: 'claude',
      sessionId: HANDOFF_SESSION,
      turns: 3,
      ended: 'finished',
      events: [],
      work: { documents: [], mixed: [], tasks: [], declared: [], commit },
    },
    ...over,
  };
}

const done: AttemptItem['outcome'] = {
  kind: 'transition',
  transition: 'done',
  result: 'pass',
  artifacts: [],
};
const toReview = { kind: 'step', step: 'review', stepTitle: 'Review' } as const;
/** Handed off to Review with Done. */
const handedToReview = (commit?: Commit) =>
  implementation(
    { outcome: done, transitionLabel: 'Done', transitionTarget: toReview },
    commit ?? committed,
  );
/** Review 1 after it, run by `actor`. */
const review = (actor: WorkflowActor): AttemptItem => ({
  kind: 'attempt',
  sequence: 3,
  step: 'review',
  stepTitle: 'Review',
  attempt: 1,
  startedAt: '2026-12-16T09:05:00Z',
  actor,
});

const read = (...items: HistoryItem[]): HandoffInput['history'] => ({
  state: 'read',
  history: { subject: { kind: 'task', specId: 'sso', taskId: TASK }, items },
});

const implementationInput = (history: HandoffInput['history']): HandoffInput => ({
  attempt: { stepId: 'implement', stepTitle: 'Implementation', attempt: 2 },
  sessionId: HANDOFF_SESSION,
  taskId: TASK,
  history,
});

export interface HandoffCase {
  /** "1" to "18" (the states), "C1" to "C5" (the commit row variants). */
  readonly id: string;
  readonly name: string;
  /** Absent: the history is not read yet, and the record shows nothing (16). */
  readonly input?: HandoffInput;
}

export const handoffStates: readonly HandoffCase[] = [
  {
    id: '1',
    name: "Handed off, the next step's agent ran in another Session",
    input: implementationInput(read(handedToReview(), review(agent('s-review-1')))),
  },
  {
    id: '2',
    name: 'Handed off, the next step ran in this Session',
    input: implementationInput(read(handedToReview(), review(agent(HANDOFF_SESSION)))),
  },
  {
    id: '3',
    name: 'Handed off, the next step not started',
    input: implementationInput(read(handedToReview())),
  },
  {
    id: '4',
    name: 'Handed back to you (your own attempt of the next step)',
    input: implementationInput(read(handedToReview(), review(person('runtime:trusted-local')))),
  },
  {
    id: '5',
    name: 'Handed off to another person',
    input: implementationInput(read(handedToReview(), review(person('user:anna.nowak')))),
  },
  {
    id: '6',
    name: 'Handed off, then returned before the next step started',
    input: implementationInput(
      read(handedToReview(), {
        kind: 'return',
        sequence: 3,
        at: '2026-12-16T09:10:00Z',
        to: 'implement',
      }),
    ),
  },
  {
    id: '7',
    name: 'Returned by the owner during the attempt',
    input: implementationInput(
      read(implementation({ outcome: { kind: 'returned', to: 'implement' } })),
    ),
  },
  {
    id: '8',
    name: 'A fail result handed off (changes requested)',
    input: {
      attempt: { stepId: 'review', stepTitle: 'Review', attempt: 1 },
      sessionId: 's-review-1',
      taskId: TASK,
      history: read(
        {
          ...review(agent('s-review-1')),
          endedAt: '2026-12-16T10:00:00Z',
          outcome: { kind: 'transition', transition: 'changes', result: 'fail', artifacts: [] },
          transitionLabel: 'Changes required',
          transitionVerdict: 'returns',
          transitionTarget: { kind: 'step', step: 'implement', stepTitle: 'Implementation' },
          agent: { ...implementation().agent!, attemptId: 'a-review-1', sessionId: 's-review-1' },
        },
        { ...implementation({ sequence: 4, attempt: 3, actor: agent('s-implementation-3') }) },
      ),
    },
  },
  {
    id: '9',
    name: 'Result waiting for your confirmation',
    input: implementationInput(read(implementation({ outcome: done, transitionLabel: 'Done' }))),
  },
  {
    id: '9b',
    name: 'Result waiting for your confirmation, transition without a label',
    input: implementationInput(read(implementation({ outcome: done }))),
  },
  {
    id: '10',
    name: 'Result rejected',
    input: implementationInput(
      read(
        implementation({
          outcome: done,
          transitionLabel: 'Done',
          confirmation: {
            state: 'rejected',
            at: '2026-12-16T09:20:00Z',
            actor: person('runtime:trusted-local'),
          },
        }),
      ),
    ),
  },
  {
    id: '11',
    name: 'Completed the workflow',
    input: implementationInput(
      read(
        implementation({
          outcome: done,
          transitionLabel: 'Done',
          transitionTarget: { kind: 'terminal', outcome: 'completed' },
        }),
      ),
    ),
  },
  {
    id: '12',
    name: 'Abandoned the workflow',
    input: implementationInput(
      read(
        implementation({
          outcome: { kind: 'transition', transition: 'abandon', artifacts: [] },
          transitionLabel: 'Abandoned',
          transitionTarget: { kind: 'terminal', outcome: 'abandoned' },
        }),
      ),
    ),
  },
  {
    id: '13',
    name: 'The attempt goes on in another Session',
    input: implementationInput(
      read(implementation({ actor: agent('s-implementation-2b'), endedAt: undefined })),
    ),
  },
  {
    id: '14',
    name: 'Ended without a result',
    input: implementationInput(
      read(implementation({ outcome: { kind: 'abandoned' } }, { state: 'none' })),
    ),
  },
  {
    id: '15',
    name: 'The latest attempt handed off, nothing waits here',
    input: implementationInput(read(handedToReview(), review(agent('s-review-1')))),
  },
  { id: '16', name: 'History not read yet: nothing is shown' },
  {
    id: '17',
    name: 'History read failed',
    input: implementationInput({ state: 'failed' }),
  },
  {
    id: '17b',
    name: 'The attempt missing from the history',
    input: implementationInput(read(review(agent('s-review-1')))),
  },
  {
    id: '18',
    name: 'Archived Specification (history not read)',
    input: implementationInput({ state: 'archived' }),
  },
];

export const handoffCommitVariants: readonly HandoffCase[] = [
  {
    id: 'C1',
    name: 'Committed by you',
    input: implementationInput(read(handedToReview({ ...committed, by: 'owner' }))),
  },
  {
    id: 'C2',
    name: 'Interrupted: work in progress',
    input: implementationInput(
      read(
        implementation(
          { outcome: { kind: 'interrupted' } },
          { ...committed, interrupted: { work: 'commit' } },
        ),
      ),
    ),
  },
  {
    id: 'C3',
    name: 'Suspended: records only',
    input: implementationInput(
      read(
        implementation(
          { outcome: { kind: 'abandoned' } },
          { ...committed, suspended: { by: 'owner' } },
        ),
      ),
    ),
  },
  {
    id: 'C4',
    name: 'Not committed, pending, failed or no new commit: no commit row',
    input: implementationInput(
      read(handedToReview({ state: 'failed', code: 'GIT_COMMIT_FAILED' })),
    ),
  },
  {
    id: 'C5',
    name: 'A long step, result and agent',
    input: {
      attempt: {
        stepId: 'implement',
        stepTitle: 'Implementation of transactional messaging in every service',
        attempt: 2,
      },
      sessionId: HANDOFF_SESSION,
      taskId: TASK,
      history: read(
        implementation({
          stepTitle: 'Implementation of transactional messaging in every service',
          outcome: done,
          transitionLabel: 'Ready for an independent review',
          transitionTarget: {
            kind: 'step',
            step: 'review',
            stepTitle: 'Independent review of the transactional messaging change',
          },
        }),
        {
          ...review(agent('s-review-1')),
          stepTitle: 'Independent review of the transactional messaging change',
          actor: {
            class: 'agent',
            details: {
              provider: 'claude',
              providerTitle: 'Claude',
              modelTitle: 'Opus 5.5 (1M context, extended thinking)',
              sessionId: 's-review-1',
            },
          },
        },
      ),
    },
  },
];
