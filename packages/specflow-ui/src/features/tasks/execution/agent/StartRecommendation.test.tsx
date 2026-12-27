// @vitest-environment jsdom
import { focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentStepExecutionRequest } from '@nevo/specflow-contracts/workflow';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { SessionChoiceFixture } from './sessionChoice.stories-support';
import {
  allStopped,
  allUsedUp,
  changed,
  changedWithEarlierEffort,
  claude,
  codex,
  noneAvailable,
  nonePreferred,
  noneSuitable,
  onlyAuthorAvailable,
  onlyAuthorWithinLimit,
  otherProvider,
  otherSessionWithinLimit,
  preferredUsedUp,
  recommendedSession,
  repeatedAtHighestEffort,
  repeatedFinding,
  safeDefault,
  sessionAtLimit,
  stoppedProvider,
  stoppedSession,
  switching,
} from './startRecommendation.stories-support';

beforeEach(stubLayoutApis);
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
});

const SPENT = 'This agent has used its limit. Starting may add cost or fail.';

async function opened(props: Parameters<typeof SessionChoiceFixture>[0]) {
  const start = vi.fn<(request: AgentStepExecutionRequest) => void>();
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <SessionChoiceFixture {...props} onStart={start} />
    </LocalizationProvider>,
  );
  const dialog = await screen.findByRole('dialog');
  const agent = (name: string) =>
    within(dialog).findByRole<HTMLInputElement>('radio', { name, description: /./ });
  const submit = () =>
    within(dialog).getByRole<HTMLButtonElement>('button', {
      name: /^(Run|Continue) with agent$/,
    });

  return {
    dialog,
    start,
    agent,
    submit,
    note: () => dialog.querySelector('[data-start-note]')?.textContent,
    cardOf: async (name: string) =>
      (await agent(name)).closest('[data-choice-card]')?.textContent ?? '',
    started: async () => {
      await waitFor(() => expect(submit().disabled).toBe(false));
      fireEvent.click(submit());
      await waitFor(() => expect(start).toHaveBeenCalled());

      return start.mock.lastCall![0];
    },
  };
}

describe('the default of the start dialog', () => {
  it('marks the recommended agent with its reason and adds no text above the choice', async () => {
    const { agent, cardOf, note, started } = await opened(otherProvider);

    expect((await agent('Codex')).checked).toBe(true);
    expect(await cardOf('Codex')).toContain(
      'Recommended · Another provider than the author of the changes.',
    );
    expect(await cardOf('Claude')).toContain('Author of the changes.');
    expect(note()).toBeUndefined();
    expect(await started()).toMatchObject({
      asRecommended: true,
      session: { kind: 'fresh' },
      provider: codex.provider,
      model: codex.model,
      effort: 'high',
    });
  });

  it('selects a safe default without a mark or a message', async () => {
    const { dialog, agent, note } = await opened(safeDefault);

    expect((await agent('Claude')).checked).toBe(true);
    expect(within(dialog).queryByText('Recommended')).toBeNull();
    expect(note()).toBeUndefined();
  });

  it('marks a recommended Session at its card and accepts it as recommended', async () => {
    const { dialog, started } = await opened(recommendedSession);
    const mark = await within(dialog).findByText('Recommended');

    expect(within(mark.closest('label')!).getByRole<HTMLInputElement>('radio').checked).toBe(true);
    expect(await started()).toMatchObject({
      asRecommended: true,
      session: { kind: 'reuse', sessionId: 's-1' },
    });
  });

  it('warns about a Session at its limit with the reset, and still starts it', async () => {
    const { dialog, note, submit } = await opened(sessionAtLimit);

    await waitFor(() => expect(note()).toMatch(/has used its limit.* Reset: .*\d/));
    expect(within(dialog).queryByText('Recommended')).toBeNull();
    expect(within(dialog).getAllByText('Limit 100%').length).toBe(1);
    expect(submit().disabled).toBe(false);
  });

  it('selects an earlier Session of the step that can work instead of one at its limit', async () => {
    const { dialog, note, started } = await opened(otherSessionWithinLimit);

    expect(await within(dialog).findAllByText('Recommended')).toHaveLength(1);
    expect(note()).toBeUndefined();
    expect(await started()).toMatchObject({ session: { kind: 'reuse', sessionId: 's-3' } });
  });

  it('selects nobody when all limits are used up; one chosen by hand starts', async () => {
    const { agent, cardOf, note, submit, started } = await opened(allUsedUp);
    await agent('Claude');

    await waitFor(async () => expect(await cardOf('Codex')).toContain('Limit 100%'));
    expect(await cardOf('Codex')).not.toContain('Available');
    expect(note()).toMatch(
      /^All agents have used their limits\. You can still choose one, but it may add cost or fail\. Earliest reset: .*\d/,
    );
    expect(submit().disabled).toBe(true);
    expect(submit().className).not.toContain('bg-action-primary');

    fireEvent.click(await agent('Codex'));
    expect(note()).toBe(SPENT);
    const request = await started();
    expect(request).toMatchObject({ provider: 'codex' });
    expect(request).not.toHaveProperty('asRecommended');
  });

  it('says that only the preferred agents used their limits while another one is free', async () => {
    const { agent, note, started } = await opened(preferredUsedUp);
    await agent('Antigravity');

    await waitFor(() =>
      expect(note()).toBe(
        'All preferred agents have used their limits. You can choose another agent.',
      ),
    );
    fireEvent.click(await agent('Antigravity'));
    expect(await started()).toMatchObject({ provider: 'antigravity' });
  });

  it('says why nobody is selected: only the author can run, or nobody can', async () => {
    const suitable = await opened(noneSuitable);
    await suitable.agent('Claude');
    expect(suitable.note()).toBe(
      "Only the author's provider is available now. You can still choose it.",
    );
    expect(await suitable.cardOf('Claude')).toContain('Author of the changes.');
    expect(within(suitable.dialog).queryByText(/settings name no agent/)).toBeNull();
    cleanup();

    const { dialog } = await opened(noneAvailable);
    const alert = await within(dialog).findByRole('alert');
    expect(within(alert).getByText('No agent can start now')).toBeTruthy();
    // Outside the live region, so that "Checking…" does not repeat the refusal.
    expect(
      within(dialog).getByRole('button', { name: 'Check again' }).closest('[role="alert"]'),
    ).toBeNull();
    expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
  });

  it('does not say that one can be chosen when every agent is stopped', async () => {
    const { dialog, agent, note, submit } = await opened(allStopped);

    expect((await agent('Codex')).disabled).toBe(true);
    expect(note()).toMatch(/^No agent can start now\. Earliest reset: .*\d/);
    expect(within(dialog).queryByText(/still choose/)).toBeNull();
    expect(within(dialog).queryByText('The agent is not ready')).toBeNull();
    expect(submit().disabled).toBe(true);
  });

  it('says that another than the author can be chosen while one only used its limit', async () => {
    const { agent, note, submit } = await opened(onlyAuthorWithinLimit);
    await agent('Codex');

    await waitFor(() =>
      expect(note()).toBe(
        "Of the preferred agents, only the author's provider is within its limit. You can choose it or another agent.",
      ),
    );
    fireEvent.click(await agent('Codex'));
    expect(submit().disabled).toBe(false);
  });

  it('speaks of no limit when the other preferred agent is only signed out', async () => {
    const { agent, note, started } = await opened(onlyAuthorAvailable);
    const other = await agent('Antigravity');

    expect(note()).toBe(
      "Of the preferred agents, only the author's provider is available now. You can choose it or another agent.",
    );
    fireEvent.click(other);
    expect(await started()).toMatchObject({ provider: 'antigravity' });
  });

  it('says that an agent outside the role can be chosen when none of the role can start', async () => {
    const { dialog, agent, note, started } = await opened(nonePreferred);
    const other = await agent('Antigravity');
    expect(note()).toBe('None of the preferred agents can start now. You can choose another one.');
    expect(within(dialog).queryByRole('alert')).toBeNull();

    fireEvent.click(other);
    expect(await started()).toMatchObject({ provider: 'antigravity' });
  });

  it('starts nothing before it shows which agent would start', async () => {
    const { dialog, submit } = await opened({ ...otherProvider, cataloguePending: true });

    expect(await within(dialog).findByText(/Loading the agents/)).toBeTruthy();
    expect(submit().disabled).toBe(true);
  });

  it("starts an agent picked by hand with the role's model and effort for it", async () => {
    const { dialog, agent, started } = await opened(otherProvider);
    fireEvent.click(await agent('Claude'));

    expect(within(dialog).getByText('Opus 5.5')).toBeTruthy();
    expect(await started()).toMatchObject({
      provider: claude.provider,
      model: claude.model,
      effort: claude.effort,
    });
  });

  it('starts an agent the role does not name with its first model and no effort', async () => {
    const { agent, started } = await opened(otherProvider);
    fireEvent.click(await agent('Antigravity'));

    expect(await started()).not.toHaveProperty('effort');
  });

  it('reads the limits again when a recommended agent still shows its renewed limit', async () => {
    const { cardOf } = await opened({
      ...otherProvider,
      limits: 'stalePartial',
      limitsLater: 'typical',
    });

    await waitFor(async () => expect(await cardOf('Codex')).toContain('22%'));
    expect(await cardOf('Codex')).toContain('Recommended');
  });

  it('starts the agent it shows when the catalogue could not be read', async () => {
    const { started } = await opened({ ...otherProvider, catalogueFails: true });

    expect(await started()).toMatchObject({
      asRecommended: true,
      provider: codex.provider,
      model: codex.model,
      effort: 'high',
    });
  });

  it('names the agent chosen before the dialog when the catalogue could not be read', async () => {
    const { dialog, started } = await opened({
      ...otherProvider,
      catalogueFails: true,
      initialChoice: { providerId: 'antigravity', modelId: 'gemini-4-neon-high' },
    });

    const said = (await within(dialog).findByText(/could not be listed/)).textContent;
    expect(said).toContain('Antigravity');
    expect(said).not.toMatch(/Codex|settings/);
    expect(await started()).toMatchObject({ provider: 'antigravity', model: 'gemini-4-neon-high' });
  });

  it('says that the context stays behind when a finding came back', async () => {
    const { note, cardOf } = await opened(repeatedFinding);

    expect(await cardOf('Claude')).toContain(
      'Recommended · New session with higher effort because a finding returned.',
    );
    expect(note()).toBe('The context of the earlier session is not carried over.');
    cleanup();

    // Without a higher effort it names only the new session.
    const highest = await opened(repeatedAtHighestEffort);
    expect(await highest.cardOf('Claude')).toContain(
      'Recommended · New session, because the same finding came back.',
    );
  });

  it('shows what changed after a refused start, and starts nothing by itself', async () => {
    const { dialog, agent, start, started } = await opened(changed);
    await agent('Claude');
    await started();

    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain(
      'The recommendation changed: earlier Claude · Opus 5.5 · high, now Codex · GPT-6.3-Astra · high.',
    );
    expect((await agent('Codex')).checked).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(await started()).toMatchObject({ provider: 'codex', asRecommended: true });
  });

  it('refuses a changed default also when it took over an effort from earlier work', async () => {
    const { dialog, agent, start, started } = await opened(changedWithEarlierEffort);
    await agent('Claude');
    await waitFor(() => expect(within(dialog).getByText('max')).toBeTruthy());

    // What runs is the effort shown; what is judged is the default's own.
    expect(await started()).toMatchObject({ effort: 'max', asRecommended: { effort: 'high' } });
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'The recommendation changed: earlier Claude · Opus 5.5 · max, now Codex · GPT-6.3-Astra · high.',
    );
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('lets no changed default refuse the default agent once the owner picked it by hand', async () => {
    const { dialog, agent, started } = await opened(otherProvider);
    fireEvent.click(await agent('Claude'));
    fireEvent.click(await agent('Codex'));

    expect(within(dialog).getByText('high')).toBeTruthy();
    expect(await started()).not.toHaveProperty('asRecommended');
  });

  const { changedTo: laterAgent, ...before } = changed;
  /** The check is read again when the owner comes back to the window. */
  const comeBack = () =>
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

  it('follows a default that changed while nothing was chosen, says so and starts nothing', async () => {
    const { agent, note, start } = await opened({ ...before, laterAgent });
    expect((await agent('Claude')).checked).toBe(true);
    comeBack();

    await waitFor(async () => expect((await agent('Codex')).checked).toBe(true));
    expect(note()).toMatch(/^The recommendation changed: earlier Claude .*, now Codex /);
    expect(start).not.toHaveBeenCalled();
  });

  it('says that the agent changed also after "New session" was chosen by hand', async () => {
    const { dialog, agent, note, start } = await opened({
      ...recommendedSession,
      laterAgent: { launch: claude },
    });
    fireEvent.click(await within(dialog).findByRole('radio', { name: 'New session' }));
    expect((await agent('Codex')).checked).toBe(true);
    expect(note()).toBeUndefined();
    comeBack();

    await waitFor(async () => expect((await agent('Claude')).checked).toBe(true));
    expect(note()).toMatch(/^The recommendation changed: earlier Codex .*, now Claude /);
    expect(start).not.toHaveBeenCalled();
  });

  it('keeps an agent chosen by hand when the default changes, and says nothing', async () => {
    const { agent, cardOf, note, started } = await opened({ ...before, laterAgent });
    fireEvent.click(await agent('Antigravity'));
    comeBack();

    await waitFor(async () => expect(await cardOf('Codex')).toContain('Recommended'));
    expect((await agent('Antigravity')).checked).toBe(true);
    expect(note()).toBeUndefined();
    expect(await started()).not.toHaveProperty('asRecommended');
  });

  it('shows an agent its limit stopped with its reset, and offers no start on it', async () => {
    const { agent, cardOf, note } = await opened(stoppedProvider);

    expect((await agent('Codex')).checked).toBe(true);
    expect((await agent('Claude')).disabled).toBe(true);
    expect(await cardOf('Claude')).toMatch(/Start blocked by limit.*Limit resets /);
    expect(note()).toBeUndefined();
  });

  it('drops a stop that ended before the start from what a refused start shows', async () => {
    const { dialog, agent, cardOf, started } = await opened({
      ...stoppedProvider,
      changedTo: {
        launch: claude,
        recommendation: { state: 'recommended', excluded: [] },
        stoppedProviders: undefined,
      },
    });
    expect(await cardOf('Claude')).toContain('Start blocked by limit');
    await started();

    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'The recommendation changed: ',
    );
    expect((await agent('Claude')).checked).toBe(true);
    expect((await agent('Claude')).disabled).toBe(false);
    expect(await cardOf('Claude')).toContain('Recommended');
    expect(await cardOf('Claude')).not.toMatch(/blocked by limit|Limit resets/);
  });

  it('keeps an agent chosen by hand that its limit stopped meanwhile, and waits', async () => {
    const { recommendation, stoppedProviders } = stoppedProvider.agent!;
    const { agent, note, submit } = await opened({
      ...otherProvider,
      laterAgent: { recommendation, stoppedProviders },
    });
    fireEvent.click(await agent('Claude'));
    expect(submit().disabled).toBe(false);
    comeBack();

    await waitFor(() => expect(submit().disabled).toBe(true));
    expect((await agent('Claude')).checked).toBe(true);
    expect(submit().className).not.toContain('bg-action-primary');
    expect(note()).toBeUndefined();
  });

  it('shows a Session of a stopped provider with its reset, and offers another', async () => {
    const { dialog, note } = await opened(stoppedSession);
    const status = await within(dialog).findByText('Start blocked by limit');
    const card = status.closest('label')!;
    expect(status.className).not.toContain('text-status-attention');

    expect(within(card).getByRole<HTMLInputElement>('radio').disabled).toBe(true);
    expect(card.textContent).toMatch(/Limit resets /);
    expect(note()).toBeUndefined();
  });

  it('switches to the recommended agent; the stopped one is no choice until its reset', async () => {
    const { agent } = await opened(switching);

    expect((await agent('Codex')).checked).toBe(true);
    expect((await agent('Claude')).disabled).toBe(true);
  });
});
