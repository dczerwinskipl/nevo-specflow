// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FindingSignal, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { refusal } from '../../authoring/authoring.test-support';
import { agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';
import {
  disputed,
  disputedThenNotFixed,
  elsewhereHolds,
  endedWithFindings,
  fifteenFindings,
  findingList,
  findingsHistory,
  findingsWithBlocks,
  heldWithFindings,
  manyFindings,
  notFixed,
  onlyPendingFindings,
  raisedPending,
  repeatingSignals,
  reviewWithFindings,
  reviewWithoutF5,
  runFindings,
  suspensionChanges,
  unanswered,
  unreadableRun,
  withAnswers,
  you,
  yourWorkWithFindings,
} from './findings.stories-support';
import { FindingDecisionDialog } from './FindingDecisionDialog';
import { Screen, never, onOpenFindings, openMenu, show } from './findings.test-support';
import { MARKED_VERIFIED } from './findingsModel';

afterEach(cleanup);

/** Opens or hides the details of a finding; returns its row. */
const toggle = async (id: string) => {
  const button = await screen.findByRole('button', { name: new RegExp(`etails of ${id}$`, 'u') });
  fireEvent.click(button);

  return button.closest('li')!;
};

const decide = async (id: string, action: string) => {
  fireEvent.click(within(await openMenu(id)).getByRole('menuitem', { name: action }));

  return screen.findByRole('dialog');
};

const working = { ...agentAttemptProjection('working'), findings: runFindings() };

describe('the Review findings screen', () => {
  it('groups the findings and leads each one with its problem, then where it stands', async () => {
    show('screen', reviewWithFindings());

    const blocking = (await screen.findByText('Blocking')).closest('section')!;
    expect(within(blocking).getAllByRole('listitem')).toHaveLength(2);
    await screen.findAllByText(/F2 · Review/);
    const first = within(blocking).getAllByRole('listitem')[0]!;
    expect(first.textContent).toMatch(
      /^The refresh path drops.*Not fixed yet.*F2 · Review · src\/session\/refresh\.ts:48.*Details$/,
    );
    expect(await screen.findByText('Disputed by the agent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Non-blocking' }));
    expect(screen.getByText('Waiting for an answer')).toBeTruthy();
    expect(document.querySelector('[data-findings-intro]')!.textContent).toContain(
      'Your turn in Review: check the findings, then finish the step.',
    );
  });

  it('shows the newest word and the dispute it answered without the details', async () => {
    show('screen', reviewWithFindings(runFindings([disputedThenNotFixed])));

    const row = (await screen.findByRole('button', { name: 'Details of F10' })).closest('li')!;
    expect(row.textContent).toMatch(
      /Not fixed yet: A tab that sends no request.*sign-in page\.Disputed by the agentF10/,
    );
    // Its first paragraph only; the reason of the dispute and the first round are history.
    expect(row.textContent).not.toContain('Requirement R7');
    expect(row.textContent).not.toContain('at their next request');

    expect((await toggle('F10')).textContent).toMatch(
      /Requirement R7.*Disputed by the agent · Dec 21, .*next request\..*Still not fixed: The cookie.*Fixed by the agent .*clears the cookie\./,
    );
    expect(within(row).getAllByText('Disputed by the agent')).toHaveLength(1);
  });

  it('keeps blocks, images and links out of a closed row, and gives them in the details', async () => {
    show('screen', reviewWithFindings(runFindings(findingsWithBlocks)));

    const row = async (id: string) =>
      (await screen.findByRole('button', { name: `Details of ${id}` })).closest('li')!;
    const code = await row('F11');
    expect(code.textContent).toMatch(
      /^A request after the logout is still accepted\.Not fixed yet: It still fails:F11/,
    );
    const image = await row('F12');
    expect(image.textContent).toMatch(
      /^The sign-in page with two error messages.*the decision about errors\.F12/,
    );
    // Nothing to read: the lead alone, without a colon.
    expect((await row('F13')).textContent).toMatch(/has no limit\.Not fixed yetF13/);
    expect(document.querySelector('[data-finding] :is(pre, img, a, [tabindex="0"])')).toBeNull();

    await toggle('F11');
    expect(code.querySelectorAll('pre')).toHaveLength(2);
    await toggle('F12');
    expect(image.querySelectorAll('img, a')).toHaveLength(2);
  });

  it('shows a text that starts with a tag as it is written', async () => {
    const text = '<dialog> has no accessible name.';
    show('screen', reviewWithFindings(runFindings([{ ...notFixed, text }])));

    const row = (await screen.findByRole('button', { name: 'Details of F2' })).closest('li')!;
    expect(within(row).getByText(text).tagName).toBe('P');
  });

  it('says a person disputed it when a person answered, and never credits the agent', async () => {
    const [answer] = disputed.answers;
    show(
      'screen',
      reviewWithFindings(runFindings([{ ...disputed, answers: [{ ...answer!, actor: you }] }])),
    );

    expect(await screen.findByText('Disputed by you')).toBeTruthy();
    expect(screen.queryByText('Disputed by the agent')).toBeNull();
  });

  it('shows the closed ones only once their group is opened, with what became of each', async () => {
    show('screen', reviewWithFindings());

    fireEvent.click(await screen.findByRole('button', { name: /Closed/ }));
    expect(await screen.findByText('F1 · Review · src/session/refresh.ts:48')).toBeTruthy();
    expect(screen.getByText('Unfounded')).toBeTruthy();
    // The reason and who closed it are in the details, for a verified one too.
    expect(screen.queryByText('Checked with a changed state.')).toBeNull();
    const verified = await toggle('F1');
    expect(verified.textContent).toMatch(/Verified · Dec 21, .*: Checked with a changed state\./);
    expect(verified.textContent).toContain(
      'Raised in Review, attempt 1 · Closed in Review, attempt 2',
    );
    // Every round stays readable, the newest first.
    expect((await toggle('F4')).textContent).toMatch(
      /Closed by the owner · Dec 21, .*Disputed by you .*every night\..*Still not fixed: Entries of people.*Fixed by the agent .*removed at sign-in\./,
    );
    // What the review rejected had an answer: it stays readable.
    expect((await toggle('F3')).textContent).toMatch(
      /Unfounded · Dec 21, .*: The logged value is the public client id\..*Disputed by the agent/,
    );
  });

  it('keeps the open ones when the closed ones cannot be read, and retries', async () => {
    const findings = vi
      .fn(() => Promise.resolve(findingList()))
      .mockRejectedValueOnce(new Error('not read'));
    show('screen', reviewWithFindings(), { findings });

    fireEvent.click(await screen.findByRole('button', { name: /Closed/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('F4 · Review · screens.md')).toBeTruthy();
    expect(screen.getByText('Blocking')).toBeTruthy();
  });

  it.each([
    ['another agent', elsewhereHolds.otherAgent, /in the same checkout/],
    ['an unknown agent', elsewhereHolds.unknownAgent, /cannot tell whether an agent/],
    ['a commit that waits', elsewhereHolds.commitPending, /not committed yet/],
    ['a failed commit', elsewhereHolds.commitFailed, /the commit failed/],
    ['a failed stash', elsewhereHolds.stashFailed, /^Stashing the agent’s work failed\./],
    ['a discard that waits', elsewhereHolds.discardPending, /^SpecFlow is discarding/],
  ])('gives the reason of the menu in the introduction: %s', async (_name, held, reason) => {
    show('screen', { ...reviewWithFindings(), ...held });

    const menu = await openMenu('F2');
    const note = within(menu).getByText(reason).textContent;
    const intro = document.querySelector('[data-findings-intro]')!.textContent;
    expect(intro).toBe(note);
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
    expect(screen.queryByText('Blocking')).toBeNull();
  });

  it('reads the history again when the projection shows a newer attempt', async () => {
    let projection = reviewWithFindings(runFindings([]));
    const history = vi.fn<WorkflowExecutionApi['history']>(() =>
      Promise.resolve({ ...findingsHistory(), items: [] }),
    );
    const { client } = show('screen', () => projection, { history });

    // The step's title is not known yet: its id is never shown instead.
    expect(await screen.findByText('F1 · src/session/refresh.ts:48')).toBeTruthy();
    expect(screen.queryByText(/· review ·/)).toBeNull();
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
    expect(await screen.findByText('F1 · Review · src/session/refresh.ts:48')).toBeTruthy();
    expect(history).toHaveBeenCalledTimes(reads + 1);
  });

  it('opens the closed ones at once when nothing else is listed', async () => {
    show('screen', endedWithFindings(runFindings([])));

    expect(await screen.findByText('F4 · Review · screens.md')).toBeTruthy();
    expect(screen.getByText(/^Risk accepted/)).toBeTruthy();
  });

  it('says of every open finding that it was left open once the workflow ended', async () => {
    show('screen', endedWithFindings(runFindings()));

    expect(await screen.findAllByText('Left open when the workflow ended')).toHaveLength(3);
    expect(screen.queryByText('Waiting for an answer')).toBeNull();
    // What was said last stays readable.
    expect((await toggle('F2')).textContent).toContain('Not fixed yet: The first request keeps it');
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
    const blocking = screen.getByText('Blocking').closest('section')!;
    expect(
      within(blocking).getByText('If you confirm the result, it is closed as verified'),
    ).toBeTruthy();
    expect(within(blocking).getAllByRole('listitem')).toHaveLength(2);
  });

  it('tells what Confirm of a held suspension changes in the same way', async () => {
    show('screen', heldWithFindings(suspensionChanges, runFindings()));

    expect(
      await screen.findByText(/^The result of Implementation waits for your confirmation/),
    ).toBeTruthy();
    const raised = screen.getByText('New, not confirmed yet').closest('section')!;
    expect(within(raised).getByText(/^F9 · Implementation · /)).toBeTruthy();
    const blocking = screen.getByText('Blocking').closest('section')!;
    expect(
      within(blocking).getByText('If you confirm the result, it is to be verified'),
    ).toBeTruthy();
    expect((await toggle('F2')).textContent).toContain('wait for the same refresh');
  });

  it('says that the owner’s answer is saved, not that the result waits for it', async () => {
    const { position } = agentAttemptProjection('confirmation');
    show('screen', {
      ...reviewWithFindings(runFindings()),
      position: {
        ...position,
        answer: { state: 'saved', decision: 'confirm', requestId: 'r', savedAt: '2026-12-29' },
      } as typeof position,
    });

    expect(await screen.findByText(/^Your answer to the result of .+ is saved\./)).toBeTruthy();
    expect(screen.queryByText(/waits for your confirmation/)).toBeNull();
  });

  it.each([
    ['confirm', 'Once your confirmation is applied, it is to be verified'],
    ['reject', undefined],
  ] as const)('does not ask to confirm a result that is answered (%s)', async (decision, text) => {
    const { position } = agentAttemptProjection('confirmation');
    show('screen', {
      ...reviewWithFindings(runFindings(undefined, { pending: [...suspensionChanges] })),
      position: {
        ...position,
        answer: { state: 'saved', decision, requestId: 'r', savedAt: '2026-12-29' },
      } as typeof position,
    });

    await screen.findByText(/is saved\./);
    expect(screen.queryByText(/If you confirm the result/)).toBeNull();
    expect(screen.queryByText(/after you confirm/)).toBeNull();
    expect(screen.queryAllByText(/Once your confirmation is applied/).length > 0).toBe(
      text !== undefined,
    );
    if (text) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it('shows the first findings of a run, all in a held suspension', async () => {
    show('screen', heldWithFindings(raisedPending));

    expect(await screen.findByText('New, not confirmed yet')).toBeTruthy();
    expect(document.querySelectorAll('[data-finding]')).toHaveLength(2);
  });
});

describe('which groups are open', () => {
  const expanded = () =>
    [...document.querySelectorAll('[data-findings]')]
      .filter((group) =>
        group.querySelector(
          '[aria-expanded="true"][data-spec-section-header], [data-spec-section-header] [aria-expanded="true"]',
        ),
      )
      .map((group) => group.getAttribute('data-findings'));

  it.each([
    ['blocking ones', reviewWithFindings(), ['blocking']],
    ['no blocking one', reviewWithFindings(runFindings([unanswered])), ['minor']],
    ['only closed ones', reviewWithFindings(runFindings([])), ['closed']],
    [
      'new ones that wait for confirmation',
      {
        ...agentAttemptProjection('confirmation'),
        findings: runFindings(undefined, { pending: raisedPending }),
      },
      ['blocking', 'pending'],
    ],
    ['an ended workflow', endedWithFindings(runFindings()), ['open']],
  ])('with %s', async (_name, projection, groups) => {
    show('screen', projection);

    await waitFor(() => expect(expanded()).toEqual(groups));
  });
});

describe('the details of a finding', () => {
  it('shortens the place in a closed row and gives it whole in the details', async () => {
    show('screen', reviewWithFindings());
    const button = await screen.findByRole('button', { name: 'Details of F2' });
    const row = button.closest('li')!;
    const seen = () => {
      const copy = row.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('.sr-only').forEach((node) => node.remove());

      return copy.textContent;
    };

    expect(seen()).toContain(' · refresh.ts:48');
    expect(seen()).not.toContain('src/session/refresh.ts');
    // Assistive technology has the whole place.
    expect(within(row).getByText(/· src\/session\/refresh\.ts:48$/).className).toBe('sr-only');

    fireEvent.click(button);
    expect(seen()).toContain('src/session/refresh.ts:48');
  });

  it('opens and hides them in place: the whole text, the last word and the attempts', async () => {
    const [long] = manyFindings(1, 1);
    show('screen', reviewWithFindings(runFindings([long!])));
    const button = await screen.findByRole('button', { name: 'Details of F5' });
    const row = button.closest('li')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(row.textContent).not.toContain('Found while reading');
    // The newest word is short enough for the closed row.
    expect(row.textContent).toContain('still refresh twice');

    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(button);
    expect(row.textContent).toContain('Found while reading');
    expect(row.textContent).toContain(
      'Not fixed yet: Two Runtimes on one store still refresh twice.',
    );
    await waitFor(() =>
      expect(row.textContent).toContain(
        'Raised in Review, attempt 1 · Last answer in Implementation, attempt 2 · Last checked in Review, attempt 2',
      ),
    );

    fireEvent.click(button);
    expect(row.textContent).not.toContain('Found while reading');
  });
});

describe('opened from attention', () => {
  const many = (signals: readonly FindingSignal[]) =>
    reviewWithFindings(runFindings(manyFindings(15, 5), { signals: [...signals] }));
  const isOpen = (id: string) => screen.queryByRole('button', { name: `Hide details of ${id}` });

  it('with one signal: its finding is open, says why and has the focus', async () => {
    show(<Screen named={[['F9']]} />, many([repeatingSignals[0]!]));

    await waitFor(() => expect(document.activeElement?.getAttribute('data-finding')).toBe('F9'));
    expect(document.activeElement!.textContent).toContain('Still open after 3 reported fixes');
    expect(isOpen('F9')).toBeTruthy();
    expect(isOpen('F5')).toBeNull();
    // Its group is the only open one.
    expect(screen.queryByRole('button', { name: 'Details of F10' })).toBeNull();
  });

  it('with several: only the one its sentence names is open, each still says its own reason', async () => {
    const minor = { ...repeatingSignals[0]!, findings: ['F11'] };
    show(<Screen named={[['F9'], ['F6', 'F8'], ['F11']]} />, many([...repeatingSignals, minor]));

    // The sentence tells the first signal, F9, although F6 is earlier on the screen.
    await waitFor(() => expect(document.activeElement?.getAttribute('data-finding')).toBe('F9'));
    expect(screen.getAllByRole('button', { name: /^Hide details of/ })).toHaveLength(1);
    // F11 is not blocking: its group stays closed.
    expect(screen.queryByRole('button', { name: /etails of F11$/ })).toBeNull();
    const place = 'src/session/cookie.ts got blocking findings in 2 rounds';
    for (const id of ['F6', 'F8']) {
      const row = screen.getByRole('button', { name: `Details of ${id}` }).closest('li')!;
      expect(row.textContent).toContain(place);
    }

    expect(isOpen('F9')!.closest('li')!.textContent).toContain('Still open after 3 reported fixes');
  });

  it('leads to the first open finding of a place, past a closed one', async () => {
    show(<Screen named={[['F1', 'F5']]} />, reviewWithFindings());

    await waitFor(() => expect(document.activeElement?.getAttribute('data-finding')).toBe('F5'));
    expect(isOpen('F5')).toBeTruthy();
    // The closed one's group is not opened for it.
    expect(screen.queryByRole('button', { name: /etails of F1$/ })).toBeNull();
  });

  it('leads to a closed one once the closed ones are read', async () => {
    show(
      <Screen named={[['F1']]} />,
      reviewWithFindings(
        runFindings(undefined, {
          signals: [
            { kind: 'same-place', step: 'review', findings: ['F1'], rounds: 3, place: 'a.ts' },
          ],
        }),
      ),
    );

    await waitFor(() => expect(document.activeElement?.getAttribute('data-finding')).toBe('F1'));
    expect(document.activeElement!.textContent).toContain('a.ts got blocking findings in 3 rounds');
    expect(isOpen('F1')).toBeTruthy();
  });

  it('says when the owner can decide once, in the introduction, not at the finding', async () => {
    show(<Screen named={[['F9']]} />, {
      ...working,
      findings: runFindings(manyFindings(15, 5), { signals: [repeatingSignals[0]!] }),
    });

    expect(
      await screen.findByText(
        'Agent is working on Implementation. One finding keeps coming back: you can decide about it once the agent stops.',
      ),
    ).toBeTruthy();
    expect(isOpen('F9')!.closest('li')!.textContent).toContain('Still open after 3 reported fixes');
    expect(screen.queryByText(/You can decide about a finding once/)).toBeNull();
  });

  it('orders the details: the problem, why it needs a look, the state, then where it comes from', async () => {
    show(<Screen named={[['F9']]} />, many([repeatingSignals[0]!]));

    const row = (await screen.findByRole('button', { name: 'Hide details of F9' })).closest('li')!;
    const said = [
      'Found while reading',
      'Still open after 3 reported fixes',
      'Not fixed yet',
      'F9 · Raised in Review, attempt 1',
      'docs/session.md#refreshHide details',
    ].map((text) => row.textContent.indexOf(text));
    expect(said).not.toContain(-1);
    expect(said).toEqual([...said].sort((a, b) => a - b));
    // The advice is the introduction's alone, and the attempts already name the step.
    expect(row.textContent).not.toContain('let the work continue');
    expect(row.textContent).not.toContain('F9 · Review');
  });

  it('gives the reason from Now too, and opens nothing by itself', async () => {
    show('screen', many(repeatingSignals));

    expect(await screen.findByText('Still open after 3 reported fixes')).toBeTruthy();
    expect(isOpen('F9')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('the ways to what is expected', () => {
  const taskNow = `/specs/${SPEC}/tasks/${TASK}`;
  const waiting = agentAttemptProjection('working');
  const waitsForAnswer = {
    ...waiting,
    findings: runFindings(),
    agentAttempt: {
      ...waiting.agentAttempt!,
      turn: {
        ...waiting.agentAttempt!.turn,
        state: 'working',
        waitingForOwner: { kind: 'question', interactionId: 'I-1' },
      },
    },
  } as WorkflowActionProjection;
  const heldBy = (hold: object) =>
    ({ ...reviewWithFindings(), checkoutHold: hold }) as WorkflowActionProjection;
  const blockedStep: WorkflowActionProjection = {
    ...reviewWithFindings(),
    position: { kind: 'blocked', blockers: [] },
    actions: {},
  };
  const other = { subject: { specId: 'other', taskId: 'T-9', title: 'Other' }, sessionId: 'S-9' };
  const session = waiting.agentAttempt!.sessionId;

  it.each([
    [
      'the answer an agent waits for',
      waitsForAnswer,
      'Open the agent’s session',
      `/sessions/${session}`,
    ],
    [
      'an agent that stopped',
      { ...agentAttemptProjection('stopped'), findings: runFindings() },
      'Go to the step',
      taskNow,
    ],
    ['the owner’s review', reviewWithFindings(), 'Go to the step', taskNow],
    [
      'a result to confirm',
      { ...agentAttemptProjection('confirmation'), findings: runFindings() },
      'Go to the step',
      taskNow,
    ],
    [
      'a step to start',
      { ...taskWorkflowProjection('ready-agent'), findings: runFindings() },
      'Go to the step',
      taskNow,
    ],
    ['a step that is blocked', blockedStep, 'See why', taskNow],
    [
      'an unknown outcome elsewhere',
      heldBy({ kind: 'agent-outcome-unknown', ...other }),
      'Go to the step',
      '/specs/other/tasks/T-9',
    ],
    [
      'an unknown Session Turn',
      heldBy({ kind: 'agent-outcome-unknown', ...other, sessionTurn: true }),
      'Open the agent’s session',
      '/sessions/S-9',
    ],
    [
      'a failed commit',
      { ...reviewWithFindings(), ...elsewhereHolds.commitFailed },
      'Go to the commit',
      taskNow,
    ],
    ['a run that cannot be read', unreadableRun(), 'See why', taskNow],
  ])('leads from the introduction: %s', async (_name, projection, label, path) => {
    const { router } = show('screen', projection);

    fireEvent.click(await screen.findByRole('button', { name: label }));
    // Read as one: the router's own load may replace the address right after.
    const hash = label === 'Open the agent’s session' ? '' : '#task-workflow-heading';
    await waitFor(() =>
      expect(`${router.location.pathname}${router.location.hash}`).toBe(`${path}${hash}`),
    );
  });

  it.each([
    ['an agent that works', working, 'Go to the step', taskNow],
    ['an agent that waits', waitsForAnswer, 'Open the agent’s session', `/sessions/${session}`],
    [
      'another agent in the checkout',
      heldBy({ kind: 'agent-working', ...other }),
      'Open the agent’s session',
      '/sessions/S-9',
    ],
    [
      'a failed commit',
      { ...reviewWithFindings(), ...elsewhereHolds.commitFailed },
      'Go to the commit',
      taskNow,
    ],
  ])('leads from the menu: %s', async (_name, projection, label, path) => {
    const { router } = show('screen', projection);

    fireEvent.click(within(await openMenu('F2')).getByRole('menuitem', { name: label }));
    await waitFor(() => expect(router.location.pathname).toBe(path));
  });

  it.each([
    ['nothing is expected of the owner', working],
    ['the target is not known', { ...reviewWithFindings(), ...elsewhereHolds.unknownAgent }],
  ])('offers none in the introduction when %s', async (_name, projection) => {
    show('screen', projection);

    await screen.findByText('Blocking');
    const intro = document.querySelector('[data-findings-intro]')!;
    expect(intro.parentElement!.querySelector('button')).toBeNull();
  });

  it.each([
    [
      'the step',
      reviewWithFindings(),
      'Go to the step',
      () => document.getElementById('task-workflow-heading'),
    ],
    [
      'the retry of the commit',
      { ...reviewWithFindings(), ...elsewhereHolds.commitFailed },
      'Go to the commit',
      () => screen.getByRole('button', { name: 'Retry' }),
    ],
  ])('focuses a target on the same screen: %s', async (_name, projection, label, target) => {
    const { router } = show(
      <>
        <h2 id="task-workflow-heading">Review</h2>
        <div data-now-attempt-commit="failed">
          <button type="button">Details</button>
          <button type="button" data-attempt-commit-retry="">
            Retry
          </button>
        </div>
        <Screen />
      </>,
      projection,
    );

    fireEvent.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(document.activeElement).toBe(target()));
    expect(router.location.pathname).toBe('/');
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
    expect(screen.getByText('2 blocking')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View findings' }));
    expect(onOpenFindings).toHaveBeenCalledOnce();
    expect(execution.findings).not.toHaveBeenCalled();
  });

  it('leads with what needs the person while they work on the step, not with all open ones', async () => {
    const first = fifteenFindings[0]!.id;
    show(
      'now',
      yourWorkWithFindings(
        withAnswers(fifteenFindings, { [first]: { at: '2026-12-22T09:01:00.000Z', fixed: true } }),
      ),
    );

    expect(
      (await screen.findByText('14 review findings need your answer')).closest('li')!.textContent,
    ).toBe('14 review findings need your answer4 blocking · 15 openView findings');
  });

  it('does not say so while the step has an open finding of its own', async () => {
    const [own, ...others] = fifteenFindings;
    const answer = { at: '2026-12-22T09:01:00.000Z', fixed: true as const };
    show(
      'now',
      yourWorkWithFindings([
        { ...own!, step: 'implement' },
        ...withAnswers(others, Object.fromEntries(others.map(({ id }) => [id, answer]))),
      ]),
    );

    expect(await screen.findByText('15 open review findings')).toBeTruthy();
  });

  it('says that every finding has an answer, although all are open until the review', async () => {
    const answer = { at: '2026-12-22T09:01:00.000Z', fixed: true as const };
    show(
      'now',
      yourWorkWithFindings(
        withAnswers(
          fifteenFindings,
          Object.fromEntries(fifteenFindings.map(({ id }) => [id, answer])),
        ),
      ),
    );

    expect(
      (await screen.findByText('Every review finding has an answer')).closest('li')!.textContent,
    ).toBe('Every review finding has an answer15 openView findings');
  });

  it.each([
    ['only those', onlyPendingFindings, '2 new findings, not confirmed yet', ''],
    [
      'beside open ones',
      runFindings(undefined, { pending: raisedPending }),
      '3 open review findings',
      '2 blocking · 2 new, not confirmed yet',
    ],
  ])(
    'names what a result waiting for confirmation raises: %s',
    async (_n, findings, title, facts) => {
      show('now', { ...agentAttemptProjection('confirmation'), findings });

      const row = (await screen.findByText(title)).closest('li')!;
      expect(row.textContent).toBe(`${title}${facts}View findings`);
    },
  );

  it.each([
    [
      'beside open ones',
      heldWithFindings(suspensionChanges, runFindings()),
      '3 open review findings',
      '2 blocking · 1 new, not confirmed yet',
    ],
    ['the first ones', heldWithFindings(raisedPending), '2 new findings, not confirmed yet', ''],
  ])('names what a held suspension raises: %s', async (_name, projection, title, facts) => {
    show('now', projection);

    const row = (await screen.findByText(title)).closest('li')!;
    expect(row.textContent).toBe(`${title}${facts}View findings`);
    expect(screen.getByRole('button', { name: 'Confirm and suspend' })).toBeTruthy();
  });

  it('says when none of them is blocking', async () => {
    show('now', {
      ...taskWorkflowProjection('review'),
      findings: runFindings([unanswered]),
    });

    expect(await screen.findByText('1 open review finding')).toBeTruthy();
    expect(screen.getByText('Non-blocking')).toBeTruthy();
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
    expect(within(dialog).queryByRole('textbox', { name: 'Reason' })).toBeNull();
    // One count, in the footer beside Finish, so it stays visible while the list scrolls.
    const count = within(dialog).getByRole('status');
    expect(count.textContent).toBe('0 of 2 decided');
    expect(count.closest('form')).toBeNull();
    expect(
      within(dialog).getByText(/If one is still not fixed, choose another result\.$/),
    ).toBeTruthy();
    submit(dialog);
    expect(within(dialog).getAllByText('Choose what became of it.')).toHaveLength(2);

    await choose(dialog, 'F2', 'Verified');
    expect(within(dialog).getByText('1 of 2 decided')).toBeTruthy();
    expect(within(dialog).queryByRole('textbox', { name: 'Reason' })).toBeNull();
    // An outcome that needs a reason counts once it has one.
    await choose(dialog, 'F5', 'Risk accepted');
    expect(within(dialog).getByText('1 of 2 decided')).toBeTruthy();
    submit(dialog);
    expect(within(dialog).getByText('Give a reason.')).toBeTruthy();
    expect(execution.finish).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), {
      target: { value: 'Preview only.' },
    });
    expect(within(dialog).getByText('2 of 2 decided')).toBeTruthy();
    submit(dialog);
    await waitFor(() =>
      expect(execution.finish).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        expect.objectContaining({
          findings: [
            { id: 'F2', verified: MARKED_VERIFIED },
            { id: 'F5', 'risk-accepted': 'Preview only.' },
          ],
        }),
      ),
    );
  });

  it('shows each one in short, with its details on request', async () => {
    show('now', reviewWithFindings());
    const dialog = await openFinish();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));

    expect(await within(dialog).findByText('F2 · Review · src/session/refresh.ts:48')).toBeTruthy();
    // With the newest word, as on the findings screen; what was said before is in the details.
    expect(dialog.textContent).toContain('Not fixed yet: The first request keeps it');
    expect(dialog.textContent).not.toContain('Kept in the state parameter.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Details of F2' }));
    expect(dialog.textContent).toContain('Kept in the state parameter.');
  });

  describe('while the data of one is missing', () => {
    const open = async (read: () => WorkflowActionProjection) => {
      const execution = show('now', read);
      const dialog = await openFinish();
      fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));

      return { ...execution, dialog };
    };

    const outcomeOf = (dialog: HTMLElement, id: string) =>
      within(dialog).queryByRole('combobox', { name: `Outcome of ${id}` });

    it('offers no outcome for it, sends nothing and leads to the one retry', async () => {
      const { dialog, finish } = await open(reviewWithoutF5);

      expect(outcomeOf(dialog, 'F2')).toBeTruthy();
      expect(outcomeOf(dialog, 'F5')).toBeNull();
      const row = within(dialog).getByText('F5').closest('li')!;
      expect(row.textContent).toBe('F5Its text could not be read.');
      expect(within(dialog).getByText(/^Some findings are not loaded/)).toBeTruthy();

      await choose(dialog, 'F2', 'Verified');
      submit(dialog);
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Retry' }));
      expect(finish).not.toHaveBeenCalled();
    });

    it('says so while the retry reads it, and keeps the focus on the retry', async () => {
      let read: () => WorkflowActionProjection = reviewWithoutF5;
      const { dialog } = await open(() => read());
      read = () => never() as never;
      const retry = within(dialog).getByRole('button', { name: 'Retry' });
      retry.focus();
      fireEvent.click(retry);

      expect(await within(dialog).findByText('Loading its text…')).toBeTruthy();
      expect(within(dialog).queryByText('Its text could not be read.')).toBeNull();
      expect(outcomeOf(dialog, 'F5')).toBeNull();
      expect(document.activeElement).toBe(retry);
    });

    it('still takes another result', async () => {
      const { dialog, finish } = await open(reviewWithoutF5);
      fireEvent.click(within(dialog).getByRole('radio', { name: /^Changes requested/ }));
      fireEvent.change(within(dialog).getByRole('textbox', { name: /^Feedback/ }), {
        target: { value: 'Fix the refresh.' },
      });
      submit(dialog);
      await waitFor(() => expect(finish).toHaveBeenCalledOnce());
    });

    it('takes the outcome once the retry brought it, and keeps the earlier answers', async () => {
      let projection = reviewWithFindings();
      const { dialog, finish, client } = await open(() => projection);
      await choose(dialog, 'F5', 'Verified');
      projection = reviewWithoutF5();
      await client.invalidateQueries({ queryKey: ['specifications'] });
      await waitFor(() => expect(outcomeOf(dialog, 'F5')).toBeNull());
      await choose(dialog, 'F2', 'Verified');
      expect(within(dialog).getByText('1 of 2 decided')).toBeTruthy();

      projection = reviewWithFindings();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(outcomeOf(dialog, 'F5')?.textContent).toContain('Verified'));
      expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
      submit(dialog);
      await waitFor(() => expect(finish).toHaveBeenCalledOnce());
      expect(vi.mocked(finish).mock.calls[0]![1].findings?.map(({ id }) => id)).toEqual([
        'F2',
        'F5',
      ]);
    });
  });

  it('asks again when a finding changed after its answer, and drops one that was closed', async () => {
    let projection = reviewWithFindings();
    const { finish, client } = show('now', () => projection);
    const dialog = await openFinish();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));
    await choose(dialog, 'F2', 'Verified');
    await choose(dialog, 'F5', 'Verified');

    projection = reviewWithFindings(runFindings([{ ...notFixed, text: 'Another problem.' }]));
    await client.invalidateQueries({ queryKey: ['specifications'] });
    expect(
      await within(dialog).findByText(/^This finding changed after you answered/),
    ).toBeTruthy();
    expect(within(dialog).getByText('0 of 1 decided')).toBeTruthy();
    submit(dialog);
    expect(finish).not.toHaveBeenCalled();

    await choose(dialog, 'F2', 'Verified');
    submit(dialog);
    await waitFor(() => expect(finish).toHaveBeenCalledOnce());
    expect(vi.mocked(finish).mock.calls[0]![1].findings).toEqual([
      { id: 'F2', verified: MARKED_VERIFIED },
    ]);
  });

  it('gives the count, Finish step and Cancel in this order while the footer is stacked', async () => {
    show('now', reviewWithFindings());
    const dialog = await openFinish();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));

    const footer = within(dialog).getByRole('status').closest('[data-finish-decided]')!
      .parentElement!.parentElement!;
    expect(footer.textContent).toBe('0 of 2 decidedFinish stepCancel');
  });

  it('sends no entry with another result, and keeps what was chosen', async () => {
    const execution = show('now', reviewWithFindings());
    const dialog = await openFinish();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));
    await choose(dialog, 'F2', 'Verified');
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Changes requested/ }));
    expect(within(dialog).queryByText('Open findings')).toBeNull();
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));
    expect(within(dialog).getByRole('combobox', { name: 'Outcome of F2' }).textContent).toContain(
      'Verified',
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
