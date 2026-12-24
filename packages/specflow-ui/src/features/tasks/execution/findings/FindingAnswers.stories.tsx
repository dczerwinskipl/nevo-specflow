import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { Finding, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { ApiError } from '../../../../api';
import type { SpecFlowServicesOptions } from '../../../../services';
import { agentActor, agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import { agentOptions } from '../agent/agentStart.stories-support';
import {
  WorkflowExecutionFixture,
  type WorkflowStoryScenario,
} from '../ProjectWorkflowExecution.stories-support';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';
import {
  fifteenFindings,
  findingsHistory,
  reviewWithFindings,
  runFindings,
  withAnswers,
  yourWorkWithFindings,
} from './findings.stories-support';
import { openFindings, wait } from './openFindings.stories-support';

/*
 * A person answers the findings of a review in the step they work on (workflow-execution.md, "Your
 * answers to findings") in the routed application. The fake Runtime saves the answers, or refuses
 * the first one as another device would make it.
 */

const at = (hour: number, minute: number) => new Date(2026, 11, 22, hour, minute).toISOString();
const someAnswers = withAnswers(fifteenFindings, {
  F1: { at: at(14, 20), fixed: true },
  F2: {
    at: at(14, 22),
    disputed: 'Decision D3 allows it while the login page is on another domain.',
  },
  F3: { at: at(14, 31), fixed: 'The value is now parsed as a URL and its origin compared.' },
  F7: { at: at(14, 35), fixed: true },
});
const byAgent = withAnswers(
  someAnswers,
  {
    F1: { at: at(15, 2), disputed: 'The lock covers one process only.' },
    F3: {
      at: at(15, 2),
      disputed: 'A value with a backslash (`/\\evil.example`) still passes the comparison.',
    },
  },
  agentActor,
  { step: 'implement', attempt: 3, sequence: 4 },
);

type Variant =
  | 'fresh'
  | 'some'
  | 'all'
  | 'not-started'
  | 'agent-working'
  | 'agent-disputes'
  | 'review'
  | 'elsewhere'
  | 'step-ended'
  | 'no-response';

const everyAnswered = withAnswers(
  someAnswers,
  Object.fromEntries(
    fifteenFindings
      .filter(({ id }) => !['F1', 'F2', 'F3', 'F7'].includes(id))
      .map(({ id }) => [id, { at: at(14, 50), fixed: true as const }]),
  ),
);

const run = (findings: readonly Finding[]) =>
  runFindings(findings, { closed: { verified: 0, rejected: 0, 'risk-accepted': 0 } });

function projectionOf(variant: Variant): WorkflowActionProjection {
  switch (variant) {
    case 'some':
      return yourWorkWithFindings(someAnswers);
    case 'all':
      return yourWorkWithFindings(everyAnswered);
    case 'not-started':
      return {
        ...taskWorkflowProjection('ready-agent', { agent: agentOptions.fresh }),
        findings: run(fifteenFindings),
      };
    case 'agent-working':
      return { ...agentAttemptProjection('working'), findings: run(someAnswers) };
    case 'agent-disputes':
      return yourWorkWithFindings(byAgent);
    case 'review':
      return reviewWithFindings(run(byAgent));
    default:
      return yourWorkWithFindings();
  }
}

/** The projection after a refused save: what the other device did. */
const meanwhile: Partial<Record<Variant, WorkflowActionProjection>> = {
  elsewhere: yourWorkWithFindings(
    withAnswers(fifteenFindings, {
      F1: { at: at(14, 31), disputed: 'Both requests wait for the same refresh.' },
    }),
  ),
  'step-ended': { ...agentAttemptProjection('working'), findings: run(fifteenFindings) },
};
const refusalOf = (variant: Variant) =>
  new ApiError({
    operation: 'workflow.findings-answer',
    ...(variant === 'no-response'
      ? { kind: 'network', outcome: 'unknown', retryable: true }
      : {
          ...{ kind: 'conflict', outcome: 'not-applied', retryable: false, status: 409 },
          code: variant === 'elsewhere' ? 'WORKFLOW_STATE_CONFLICT' : 'WORKFLOW_ATTEMPT_MISMATCH',
        }),
  });

function AnswersFixture({
  variant,
  locale = 'en',
}: {
  readonly variant: Variant;
  readonly locale?: 'en' | 'pl';
}) {
  const override = useMemo(() => {
    let projection = projectionOf(variant);
    let refuses = ['elsewhere', 'step-ended', 'no-response'].includes(variant);
    let minute = 40;

    return (options: SpecFlowServicesOptions): SpecFlowServicesOptions => ({
      ...options,
      taskAuthoringApi: {
        ...options.taskAuthoringApi!,
        taskActions: () => Promise.resolve(projection),
      },
      workflowExecutionApi: {
        ...options.workflowExecutionApi!,
        history: () => Promise.resolve(findingsHistory()),
        answerFinding: (_subject, { finding, answer }) => {
          if (refuses) {
            refuses = false;
            projection = meanwhile[variant] ?? projection;

            return Promise.reject(refusalOf(variant));
          }

          minute += 1;
          const open = withAnswers(
            projection.findings!.open.map((one) =>
              one.id === finding
                ? { ...one, answers: one.answers.filter(({ attempt }) => attempt !== 2) }
                : one,
            ),
            answer
              ? {
                  [finding]: {
                    at: at(14, minute),
                    ...(answer.kind === 'disputed'
                      ? { disputed: answer.text }
                      : { fixed: answer.text ?? true }),
                  },
                }
              : {},
          );
          projection = { ...projection, findings: { ...projection.findings!, open: [...open] } };

          return Promise.resolve({
            subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
            finding: open.find(({ id }) => id === finding)!,
          });
        },
      },
    });
  }, [variant]);
  const scenario: WorkflowStoryScenario =
    variant === 'review'
      ? 'review'
      : variant === 'not-started'
        ? 'ready-agent'
        : variant === 'agent-working'
          ? 'attempt-working'
          : 'hand-fresh';

  return (
    <WorkflowExecutionFixture scenario={scenario} locale={locale} overrideServices={override} />
  );
}

const meta = {
  title: 'SpecFlow/Screens/Review findings answers',
  component: AnswersFixture,
  parameters: { layout: 'fullscreen' },
  args: { variant: 'fresh', locale: 'en' },
  tags: ['visual'],
} satisfies Meta<typeof AnswersFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

// The stories run in both languages: `args.locale`.
const label = {
  view: /^(View findings|Pokaż uwagi z review)$/,
  fix: (id: string) => new RegExp(`^(Mark as fixed|Oznacz jako naprawioną): ${id}$`),
  dispute: (id: string) => new RegExp(`^(Dispute|Zakwestionuj): ${id}$`),
  change: (id: string) => new RegExp(`^(Change answer|Zmień odpowiedź): ${id}$`),
  details: (id: string) => new RegExp(`^(Details of|Szczegóły) ${id}$`),
  menu: (id: string) => new RegExp(`^(Actions for|Działania dla) ${id}$`),
  submitDispute: /^(Dispute|Zakwestionuj)$/,
  finish: /^(Finish step|Zakończ krok)$/,
  hand: /^(Hand to agent|Przekaż agentowi)/,
  all: /^(All|Wszystkie)$/,
};
const body = () => within(document.body);
const press = async (name: RegExp) =>
  userEvent.click(await body().findByRole('button', { name }, wait));
const open = (canvasElement: HTMLElement) => openFindings(canvasElement, label.view);

/** The step just started: what needs an answer, blocking ones first, with the actions under each. */
export const Start: Story = {
  play: async ({ canvasElement }) => {
    const view = await open(canvasElement);
    await expect(within(view).getByRole('button', { name: label.fix('F1') })).toBeInTheDocument();
  },
};

/** Marked with one click: it needs no answer any more, so it leaves the list and the next one has the focus. */
export const MarkedAtOnce: Story = {
  play: async ({ canvasElement }) => {
    await open(canvasElement);
    await press(label.fix('F1'));
    await waitFor(
      () => expect(body().getByRole('button', { name: label.fix('F2') })).toHaveFocus(),
      wait,
    );
  },
};

/** Some answered, the whole list, one with its details. */
export const All: Story = {
  args: { variant: 'some' },
  play: async ({ canvasElement }) => {
    const view = await open(canvasElement);
    await userEvent.click(within(view).getByRole('radio', { name: label.all }));
    await press(label.details('F3'));
  },
};

/** The same, only what still needs an answer. */
export const StillNeeded: Story = {
  args: { variant: 'some' },
  play: async ({ canvasElement }) => {
    const view = await open(canvasElement);
    await expect(view.querySelector('[data-finding="F1"]')).toBeNull();
  },
};

export const EverythingAnswered: Story = {
  args: { variant: 'all' },
  play: async ({ canvasElement }) => {
    await open(canvasElement);
  },
};

export const ChangeAnswer: Story = {
  args: { variant: 'some' },
  play: async ({ canvasElement }) => {
    const view = await open(canvasElement);
    await userEvent.click(within(view).getByRole('radio', { name: label.all }));
    await press(label.change('F1'));
    await waitFor(async () => expect(await body().findByRole('menu')).toBeVisible());
  },
};

export const DisputeDialog: Story = {
  play: async ({ canvasElement }) => {
    await open(canvasElement);
    await press(label.dispute('F2'));
    await userEvent.type(
      within(await body().findByRole('dialog')).getByRole('textbox'),
      'Decision D3 allows it while the login page is on another domain.',
    );
  },
};

export const NoteDialog: Story = {
  args: { variant: 'some' },
  play: async (context) => {
    await ChangeAnswer.play!(context);
    await userEvent.click(body().getAllByRole('menuitem')[0]!);
    await body().findByRole('dialog');
  },
};

/** The step has not started: the menu says what to do first, nothing starts by itself. */
export const NotStarted: Story = {
  args: { variant: 'not-started' },
  play: async ({ canvasElement }) => {
    await open(canvasElement);
    await press(label.menu('F1'));
    await waitFor(async () => expect(await body().findByRole('menu')).toBeVisible());
  },
};

export const AgentWorking: Story = {
  args: { variant: 'agent-working' },
  play: async ({ canvasElement }) => {
    const view = await open(canvasElement);
    await expect(within(view).queryByRole('button', { name: label.change('F1') })).toBeNull();
  },
};

/** An agent disputed two fixes of the person: its word first, theirs under it. */
export const AgentDisputes: Story = {
  args: { variant: 'agent-disputes' },
  play: async ({ canvasElement }) => {
    const view = await open(canvasElement);
    await userEvent.click(within(view).getByRole('radio', { name: label.all }));
    await press(label.details('F3'));
  },
};

/** The review after both: it verifies what each side said. */
export const ReviewAfter: Story = {
  args: { variant: 'review' },
  play: async ({ canvasElement }) => {
    await open(canvasElement);
    await press(label.details('F1'));
  },
};

/** Finish: the blocking ones without an answer apart, and the way back to them. */
export const Finish: Story = {
  args: { variant: 'some' },
  play: async () => {
    await press(label.finish);
    const dialog = await body().findByRole('dialog');
    await expect(dialog.querySelector('[data-finish-answers]')).toBeInTheDocument();
  },
};

/** The way back: the findings open at the first blocking one without an answer. */
export const FinishBackToFindings: Story = {
  args: { variant: 'some' },
  play: async () => {
    await press(label.finish);
    const answers = (await body().findByRole('dialog')).querySelector<HTMLElement>(
      '[data-finish-answers]',
    )!;
    await userEvent.click(within(answers).getByRole('button'));
    await waitFor(() => expect(document.querySelector('[data-finding="F4"]')).toHaveFocus(), wait);
  },
};

export const FinishAllAnswered: Story = {
  args: { variant: 'all' },
  play: Finish.play!,
};

/** Hand to agent: which answers it gets. */
export const HandOver: Story = {
  args: { variant: 'some' },
  play: async () => {
    await press(label.hand);
    await waitFor(
      () => expect(document.querySelector('[data-hand-answers]')).toBeInTheDocument(),
      wait,
    );
  },
};

/** Another device answered first: its answer is shown at the row, nothing was overwritten. */
export const ChangedElsewhere: Story = {
  args: { variant: 'elsewhere' },
  play: async ({ canvasElement }) => {
    await open(canvasElement);
    await press(label.fix('F1'));
    await waitFor(
      () => expect(document.querySelector('[data-finding="F1"] [role="alert"]')).toBeVisible(),
      wait,
    );
  },
};

/** The same with a typed reason, which stays. */
export const ChangedElsewhereInDialog: Story = {
  args: { variant: 'elsewhere' },
  play: async ({ canvasElement }) => {
    await open(canvasElement);
    await press(label.dispute('F1'));
    const dialog = await body().findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Allowed by decision D3.');
    await userEvent.click(within(dialog).getByRole('button', { name: label.submitDispute }));
    await within(dialog).findByRole('alert', undefined, wait);
  },
};

/** The step ended on another device: the text can still be copied. */
export const StepEnded: Story = {
  args: { variant: 'step-ended' },
  play: ChangedElsewhereInDialog.play!,
};

export const NoResponse: Story = {
  args: { variant: 'no-response' },
  play: ChangedElsewhere.play!,
};
