// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { fakeTaskAuthoringApi, refusal } from '../../authoring/authoring.test-support';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
import { agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';
import { WorkflowNow } from '../WorkflowNow';
import {
  elsewhereHolds,
  endedWithFindings,
  findingList,
  findingsHistory,
  notFixed,
  onlyPendingFindings,
  raisedPending,
  reviewWithFindings,
  runFindings,
  unanswered,
  unreadableRun,
  you,
} from './findings.stories-support';
import { FindingDecisionDialog } from './FindingDecisionDialog';
import { findingsStack } from './findingsStack';
import { MARKED_FIXED } from './findingsModel';

afterEach(cleanup);
const never = () => new Promise<never>(() => undefined);

/** The screen over its own reads, as the Secondary shows it. */
function Screen() {
  const data = findingsStack.useData({ specId: SPEC, taskId: TASK });
  const { component: Component } = findingsStack.screens.findings;

  return data.status === 'ready' ? <Component {...{ data: data.data, params: {} }} /> : null;
}

const onOpenFindings = vi.fn();
function Now() {
  const projection = useTaskActions(SPEC, TASK).data;

  return projection ? (
    <WorkflowNow
      subject={{ specId: SPEC, taskId: TASK }}
      projection={projection}
      headingId="now"
      links={{ findings: onOpenFindings }}
      firstStart={{ taskId: TASK, typeTitle: 'UI' }}
      artifactOptions={[]}
    />
  ) : null;
}

function show(
  ui: 'screen' | 'now' | ReactElement,
  read: WorkflowActionProjection | (() => WorkflowActionProjection),
  overrides: Partial<WorkflowExecutionApi> = {},
) {
  stubLayoutApis();
  // The Select scrolls its options into view; jsdom has no layout.
  Element.prototype.scrollIntoView = () => undefined;
  const defaults = createSpecFlowAppServices();
  const execution = {
    ...defaults.workflowExecutionApi,
    history: vi.fn(() => Promise.resolve(findingsHistory())),
    findings: vi.fn(() => Promise.resolve(findingList())),
    decideFinding: vi.fn<WorkflowExecutionApi['decideFinding']>(never),
    finish: vi.fn<WorkflowExecutionApi['finish']>(never),
    listSecuredWork: vi.fn(() => Promise.resolve({ items: [] })),
    ...overrides,
  };
  const client = createSpecFlowQueryClient();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi({
      taskActions: vi.fn(() => Promise.resolve(typeof read === 'function' ? read() : read)),
    }),
    workflowExecutionApi: execution,
  });
  render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          {ui === 'screen' ? <Screen /> : ui === 'now' ? <Now /> : ui}
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { ...execution, client };
}

const openMenu = async (id: string) => {
  fireEvent.keyDown(await screen.findByRole('button', { name: `Actions for ${id}` }), {
    key: 'Enter',
  });

  return screen.findByRole('menu');
};

const decide = async (id: string, action: string) => {
  fireEvent.click(within(await openMenu(id)).getByRole('menuitem', { name: action }));

  return screen.findByRole('dialog');
};

const working = { ...agentAttemptProjection('working'), findings: runFindings() };

describe('the Review findings screen', () => {
  it('groups the findings and leads each one with its problem, then where it stands', async () => {
    show('screen', reviewWithFindings());

    const mustSolve = (await screen.findByText('Must be solved')).closest('section')!;
    expect(within(mustSolve).getAllByRole('listitem')).toHaveLength(2);
    const first = within(mustSolve).getAllByRole('listitem')[0]!;
    expect(first.textContent).toMatch(
      /^The refresh path drops.*Not fixed yet: The first request keeps it.*F2 · src\/session\/refresh\.ts:48$/,
    );
    expect(await screen.findByText(/^The agent disagrees/)).toBeTruthy();
    const minor = screen.getByText('Can stay open').closest('section')!;
    expect(within(minor).getByText('Waiting for an answer')).toBeTruthy();
    expect(document.querySelector('[data-findings-intro]')!.textContent).toContain(
      'It is your turn: you are working on Review.',
    );
  });

  it('says a person disagrees when a person answered, and never credits the agent', async () => {
    show('screen', reviewWithFindings(), {
      history: vi.fn(() => Promise.resolve(findingsHistory(you))),
    });

    expect(await screen.findByText(/^You disagree/)).toBeTruthy();
    expect(screen.queryByText(/The agent disagrees/)).toBeNull();
  });

  it('shows the closed ones only once their group is opened, with what became of each', async () => {
    show('screen', reviewWithFindings());

    fireEvent.click(await screen.findByRole('button', { name: /Closed/ }));
    expect(await screen.findByText('F1 · Review, attempt 2')).toBeTruthy();
    expect(screen.getByText('F4 · Owner decision')).toBeTruthy();
    expect(screen.getByText(/^Unfounded/).parentElement!.textContent).toContain(
      'The logged value is the public client id.',
    );
  });

  it('keeps the open ones when the closed ones cannot be read, and retries', async () => {
    const findings = vi
      .fn(() => Promise.resolve(findingList()))
      .mockRejectedValueOnce(new Error('not read'));
    show('screen', reviewWithFindings(), { findings });

    fireEvent.click(await screen.findByRole('button', { name: /Closed/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('F4 · Owner decision')).toBeTruthy();
    expect(screen.getByText('Must be solved')).toBeTruthy();
  });

  it.each([
    ['another agent', elsewhereHolds.otherAgent, /in the same checkout/],
    ['an unknown agent', elsewhereHolds.unknownAgent, /cannot tell whether an agent/],
    ['a commit that waits', elsewhereHolds.commitPending, /not committed yet/],
    ['a failed commit', elsewhereHolds.commitFailed, /not committed yet/],
  ])('gives the reason of the menu in the introduction: %s', async (_name, held, reason) => {
    show('screen', { ...reviewWithFindings(), ...held });

    const menu = await openMenu('F2');
    const note = within(menu).getByText(reason).textContent;
    const intro = document.querySelector('[data-findings-intro]')!.textContent;
    expect(intro).toBe(`Problems the review found in this Task. ${note}`);
  });

  it('does not say there are none when the run cannot be read', async () => {
    show('screen', unreadableRun());

    expect(
      await screen.findByText(/cannot be shown while the workflow cannot be read/),
    ).toBeTruthy();
    expect(screen.queryByText(/There are no review findings/)).toBeNull();
  });

  it('asks for nothing on an ended workflow: its open ones are one group', async () => {
    show('screen', endedWithFindings(runFindings()));

    const open = (await screen.findByText('Open')).closest('section')!;
    expect(within(open).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByText('Must be solved')).toBeNull();
  });

  it('reads the history again when the projection shows a newer attempt', async () => {
    let projection = reviewWithFindings(runFindings([]));
    const history = vi.fn<WorkflowExecutionApi['history']>(() =>
      Promise.resolve({ ...findingsHistory(), items: [] }),
    );
    const { client } = show('screen', () => projection, { history });

    // The step's title is not known yet: its id is never shown instead.
    expect(await screen.findByText('F1')).toBeTruthy();
    expect(screen.queryByText(/review, attempt/)).toBeNull();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    const reads = history.mock.calls.length;

    history.mockImplementation(() => Promise.resolve(findingsHistory()));
    await client.invalidateQueries({ queryKey: ['specifications'] });
    expect(history).toHaveBeenCalledTimes(reads);

    const { position } = projection;
    if (position.kind !== 'active') {
      throw new Error('the fixture is active');
    }

    projection = {
      ...projection,
      position: { ...position, attempt: { ...position.attempt, number: 9 } },
    };
    await client.invalidateQueries({ queryKey: ['specifications'] });
    expect(await screen.findByText('F1 · Review, attempt 2')).toBeTruthy();
    expect(history).toHaveBeenCalledTimes(reads + 1);
  });

  it('opens the closed ones at once when nothing else is listed', async () => {
    show('screen', endedWithFindings(runFindings([])));

    expect(await screen.findByText('F4 · Owner decision')).toBeTruthy();
    expect(screen.getByText(/^Risk accepted/)).toBeTruthy();
  });

  it('says of every open finding that it was left open once the workflow ended', async () => {
    show('screen', endedWithFindings(runFindings()));

    expect(await screen.findAllByText('Left open when the workflow ended')).toHaveLength(3);
    expect(screen.queryByText('Waiting for an answer')).toBeNull();
    // What was said last stays readable.
    expect(screen.getByText(/^Not fixed yet/)).toBeTruthy();
  });

  it('tells what a result waiting for confirmation says as not decided yet', async () => {
    show('screen', {
      ...reviewWithFindings(
        runFindings(undefined, {
          pending: [
            { id: 'F2', change: 'verified', text: 'Checked.' },
            { id: 'F9', change: 'raised', place: 'a.md', severity: 'blocking', text: 'New one.' },
          ],
        }),
      ),
      position: agentAttemptProjection('confirmation').position,
    });

    const raised = (await screen.findByText('New, not confirmed yet')).closest('section')!;
    expect(within(raised).getByText('New one.')).toBeTruthy();
    expect(within(raised).queryByRole('button', { name: /^Actions for/ })).toBeNull();
    // F2 stays where it is until the owner confirms.
    const mustSolve = screen.getByText('Must be solved').closest('section')!;
    expect(
      within(mustSolve).getByText(/^If you confirm the result, it is closed as fixed:/),
    ).toBeTruthy();
    expect(within(mustSolve).getAllByRole('listitem')).toHaveLength(2);
  });
});

describe('the owner’s decision', () => {
  it('asks for a reason, then sends the decision', async () => {
    const execution = show('screen', reviewWithFindings());
    const dialog = await decide('F5', 'Accept the risk');

    const submit = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Accept the risk',
    });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(within(dialog).getByText('Give a reason.')).toBeTruthy();
    expect(execution.decideFinding).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), {
      target: { value: ' Preview only. ' },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(execution.decideFinding).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        { finding: 'F5', state: 'risk-accepted', reason: 'Preview only.' },
      ),
    );
  });

  it('says when the decision was recorded but not committed', async () => {
    show('screen', reviewWithFindings(), {
      decideFinding: vi.fn(() =>
        Promise.resolve({
          subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
          finding: { ...notFixed, state: 'risk-accepted' as const },
          postActions: [
            {
              action: 'commit-execution-state' as const,
              status: 'failed' as const,
              code: 'GIT_COMMIT_FAILED',
              message: 'display only',
            },
          ],
        }),
      ),
    });
    const dialog = await decide('F2', 'Accept the risk');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), {
      target: { value: 'Preview only.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept the risk' }));

    expect(
      await screen.findByText(/^Your decision is recorded\. .*not committed \(GIT_COMMIT_FAILED\)/),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog and the reason when the Engine refuses', async () => {
    show('screen', reviewWithFindings(), {
      decideFinding: vi.fn(() => Promise.reject(refusal('WORKFLOW_FINDING_STATE_INVALID'))),
    });
    const dialog = await decide('F2', 'Reject as unfounded');
    const reason = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Reason' });
    fireEvent.change(reason, { target: { value: 'Not a problem.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject finding' }));

    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(reason.value).toBe('Not a problem.');
  });

  it('says before the click why it has to wait while an agent works', async () => {
    show('screen', working);
    const menu = await openMenu('F2');

    expect(
      within(menu).getByText(/^You can decide about a finding once the agent stops working/),
    ).toBeTruthy();
    expect(
      within(menu).getByRole('menuitem', { name: 'Accept the risk' }).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('takes the submit away when an agent starts while the dialog is open', () => {
    show(
      <FindingDecisionDialog
        subject={{ specId: SPEC, taskId: TASK }}
        finding={notFixed}
        kind="accept"
        holdReason="An agent is working."
        onClose={vi.fn()}
        onDecided={vi.fn()}
      />,
      working,
    );

    expect(screen.getByRole('status').textContent).toContain('An agent is working.');
    expect(screen.queryByRole('button', { name: 'Accept the risk' })).toBeNull();
  });

  it('offers none once the workflow ended', async () => {
    show('screen', endedWithFindings());

    expect(await screen.findByText(/The workflow has ended/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });
});

describe('Now', () => {
  it('has one row for the open findings and reads no closed ones', async () => {
    const execution = show('now', working);

    expect(await screen.findByText('3 open review findings')).toBeTruthy();
    expect(screen.getByText('2 must be solved before approval')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View findings' }));
    expect(onOpenFindings).toHaveBeenCalledOnce();
    expect(execution.findings).not.toHaveBeenCalled();
  });

  it.each([
    ['only those', onlyPendingFindings, '2 new findings, not confirmed yet', ''],
    [
      'beside open ones',
      runFindings(undefined, { pending: raisedPending }),
      '3 open review findings',
      '2 must be solved before approval · 2 new, not confirmed yet',
    ],
  ])(
    'names what a result waiting for confirmation raises: %s',
    async (_n, findings, title, facts) => {
      show('now', { ...agentAttemptProjection('confirmation'), findings });

      const row = (await screen.findByText(title)).closest('li')!;
      expect(row.textContent).toBe(`${title}${facts}View findings`);
    },
  );

  it('says minor ones can stay open', async () => {
    show('now', {
      ...taskWorkflowProjection('review'),
      findings: runFindings([unanswered]),
    });

    expect(await screen.findByText('1 open review finding')).toBeTruthy();
    expect(screen.getByText('Can stay open')).toBeTruthy();
  });

  it.each([
    ['while the workflow runs', reviewWithFindings(runFindings([]))],
    ['after it ended', endedWithFindings(runFindings([]))],
  ])('keeps the closed ones reachable %s', async (_name, projection) => {
    show('now', projection);

    const row = (await screen.findByText('3 closed review findings')).closest('li')!;
    expect(row.textContent).toBe('3 closed review findingsView findings');
    fireEvent.click(within(row).getByRole('button', { name: 'View findings' }));
    expect(onOpenFindings).toHaveBeenCalled();
  });

  it('has no row when the run never had a finding', async () => {
    show('now', taskWorkflowProjection('review'));

    await screen.findByRole('button', { name: 'Finish step' });
    expect(screen.queryByRole('button', { name: 'View findings' })).toBeNull();
  });
});

describe('finishing with a result that waits for findings', () => {
  const openFinish = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));

    return screen.findByRole('dialog');
  };

  const submit = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finish step' }));
  const choose = async (dialog: HTMLElement, id: string, outcome: string) => {
    fireEvent.keyDown(within(dialog).getByRole('combobox', { name: `Outcome of ${id}` }), {
      key: 'Enter',
    });
    const option = await screen.findByRole('option', { name: outcome });
    fireEvent.keyDown(option, { key: 'Enter' });
  };

  it('chooses nothing for the owner, names what is missing and sends the outcomes', async () => {
    const execution = show('now', reviewWithFindings());
    const dialog = await openFinish();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));

    expect(within(dialog).getAllByText('Choose an outcome')).toHaveLength(2);
    submit(dialog);
    expect(within(dialog).getAllByText('Choose what became of it.')).toHaveLength(2);

    await choose(dialog, 'F2', 'Fixed');
    await choose(dialog, 'F5', 'Risk accepted');
    submit(dialog);
    expect(within(dialog).getByText('Give a reason.')).toBeTruthy();
    expect(execution.finish).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), {
      target: { value: 'Preview only.' },
    });
    submit(dialog);
    await waitFor(() =>
      expect(execution.finish).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({
          findings: [
            { id: 'F2', verified: MARKED_FIXED },
            { id: 'F5', 'risk-accepted': 'Preview only.' },
          ],
        }),
      ),
    );
  });

  it('sends no entry with another result, and keeps what was chosen', async () => {
    const execution = show('now', reviewWithFindings());
    const dialog = await openFinish();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));
    await choose(dialog, 'F2', 'Fixed');
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Changes requested/ }));
    expect(within(dialog).queryByText('Open findings')).toBeNull();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));
    expect(within(dialog).getByRole('combobox', { name: 'Outcome of F2' }).textContent).toContain(
      'Fixed',
    );

    fireEvent.click(within(dialog).getByRole('radio', { name: /^Changes requested/ }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Feedback/ }), {
      target: { value: 'Fix the refresh.' },
    });
    submit(dialog);
    await waitFor(() => expect(execution.finish).toHaveBeenCalledOnce());
    expect(vi.mocked(execution.finish).mock.calls[0]![1]).not.toHaveProperty('findings');
  });
});
