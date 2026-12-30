// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import type { CheckoutWaitReason } from '@nevo/specflow-contracts/documents';
import { AgentBlocker } from './AgentBlocker';
import type { UnavailableAgent } from './agentOption';

afterEach(cleanup);

const RUNTIME_LIMIT =
  '3 agents are already working in this project, as many as it allows at once (sessions.maxConcurrentAgents: 3).';

function renderBlocker(
  option: UnavailableAgent,
  locale: 'en' | 'pl' = 'en',
  inDialog = false,
  checking = false,
  filesWait?: CheckoutWaitReason,
) {
  return render(
    <LocalizationProvider instance={createSpecFlowI18n(locale)}>
      <AgentBlocker
        option={option}
        step="Implementation"
        role="Implementer agent"
        checking={checking}
        inDialog={inDialog}
        filesWait={filesWait}
        onCheckAgain={() => undefined}
      />
    </LocalizationProvider>,
  );
}

describe('AgentBlocker', () => {
  it.each([
    ['en', 'This agent cannot start now.', 'Choose another agent, or check again later.'],
    [
      'pl',
      'Ten agent nie może teraz wystartować.',
      'Wybierz innego agenta albo sprawdź ponownie później.',
    ],
  ] as const)(
    'says only that the agent is unavailable when no cause is told (%s)',
    (locale, body, hint) => {
      const { container } = renderBlocker(
        {
          kind: 'unavailable',
          reason: 'provider-not-ready',
          cause: 'agent-unavailable',
          detail: 'The agent is unavailable.',
        },
        locale,
      );

      expect(container.textContent).toContain(body);
      expect(container.textContent).toContain(hint);
      expect(container.textContent).not.toMatch(/limit|reset/i);
    },
  );

  it("says the agent limit in the catalogue's words, the setting on its own line", () => {
    const { container } = renderBlocker({
      kind: 'unavailable',
      reason: 'agent-limit',
      detail: RUNTIME_LIMIT,
    });

    expect(screen.getByText(/as many as this project runs at once/)).toBeTruthy();
    expect(screen.getByText(/A project maintainer can raise the limit\.$/)).toBeTruthy();
    // The setting is a secondary line, never part of the sentences.
    const setting = screen.getByText(/^Setting:/);
    expect(setting.textContent).toBe('Setting: sessions.maxConcurrentAgents in .nevo/config.yaml');
    expect(container.textContent).not.toContain(RUNTIME_LIMIT);
    expect(container.textContent?.match(/maxConcurrentAgents/g)).toHaveLength(1);
  });

  it('says it in Polish in a Polish UI', () => {
    const { container } = renderBlocker(
      { kind: 'unavailable', reason: 'agent-limit', detail: RUNTIME_LIMIT },
      'pl',
    );

    expect(screen.getByText(/tylu, ilu ten projekt uruchamia naraz/)).toBeTruthy();
    expect(screen.getByText(/^Ustawienie:/).textContent).toBe(
      'Ustawienie: sessions.maxConcurrentAgents w .nevo/config.yaml',
    );
    expect(container.textContent).not.toContain('already working');
  });

  it("says a fact the Runtime names in the UI's words, a provider's own check result as given", () => {
    renderBlocker(
      {
        kind: 'unavailable',
        reason: 'provider-not-ready',
        cause: 'sessions-disabled',
        detail: 'Managed agent Sessions are not enabled in this Runtime.',
      },
      'pl',
    );
    expect(screen.getByText(/Sesje agentów są wyłączone/)).toBeTruthy();
    expect(screen.queryByText(/not enabled in this Runtime/)).toBeNull();
    cleanup();

    renderBlocker(
      {
        kind: 'unavailable',
        reason: 'checkout-busy',
        cause: 'attempt-working',
        detail: 'The agent is still working on this attempt.',
      },
      'pl',
    );
    expect(screen.getByText(/Agent nadal pracuje nad tą próbą/)).toBeTruthy();
    cleanup();

    renderBlocker({
      kind: 'unavailable',
      reason: 'provider-not-ready',
      detail: 'Claude is not signed in on this machine.',
    });
    expect(screen.getByText('Claude is not signed in on this machine.')).toBeTruthy();
  });

  it('never points to a Session for a holder SpecFlow cannot tell about and cannot name', () => {
    const { container } = renderBlocker(
      {
        kind: 'unavailable',
        reason: 'checkout-busy',
        cause: 'holder-outcome-unknown',
        detail: 'SpecFlow cannot tell whether an agent is still running.',
      },
      'pl',
    );

    expect(screen.getByText(/agent, który zajmuje ten checkout, nadal pracuje/)).toBeTruthy();
    expect(screen.getByText('Sprawdź ponownie za chwilę.')).toBeTruthy();
    expect(container.textContent).not.toMatch(/sesj/i);
    expect(container.textContent).not.toContain('SpecFlow cannot tell');
    cleanup();

    renderBlocker({
      kind: 'unavailable',
      reason: 'checkout-busy',
      cause: 'holder-outcome-unknown',
    });
    expect(screen.getByText('Check again in a moment.')).toBeTruthy();
    expect(screen.queryByText(/Open its session/)).toBeNull();
  });

  it("says the owner's uncommitted work leaves out the step's own workflow state SpecFlow commits", () => {
    renderBlocker({
      kind: 'unavailable',
      reason: 'owner-work-uncommitted',
      paths: ['src/app.ts'],
      count: 1,
    });

    expect(screen.getByText('src/app.ts')).toBeTruthy();
    expect(
      screen.getByText(
        /The Branch page may count more files: SpecFlow commits the step’s own workflow files itself when it hands the step over\.$/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/^These files have changes that are not committed\./).textContent,
    ).not.toContain('Branch page');
  });

  it.each([
    ['dirty-baseline', 'Commit or undo them, then check again.', /^These files changed outside/],
    ['owner-work-uncommitted', 'Commit or undo them, then check again.', /^The agent then goes on/],
    [
      'owner-state-uncommitted',
      'Commit these files in Branch → Commit, then check again.',
      /^SpecFlow’s workflow files/,
    ],
  ] as const)(
    'says one line in a dialog, with the files and the explanation on request (%s)',
    (reason, line, explanation) => {
      renderBlocker(
        { kind: 'unavailable', reason, paths: ['a.ts', 'b.ts', 'c.ts'], count: 3 },
        'en',
        true,
      );

      expect(screen.getByText('Some files are not committed')).toBeTruthy();
      expect(screen.getByText(line).closest('[hidden]')).toBeNull();
      expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
      expect(screen.getByText('a.ts').closest('[hidden]')).not.toBeNull();
      expect(screen.getByText(explanation).closest('[hidden]')).not.toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'View 3 files' }));
      expect(screen.getByText('a.ts').closest('[hidden]')).toBeNull();
      expect(screen.getByText(explanation).closest('[hidden]')).toBeNull();
    },
  );

  it.each([
    ['attempt-open', 'SpecFlow commits them when the other agent’s step ends.', true],
    [
      'other-specification',
      'Commit them in the other specification, then check again.',
      // They did not change outside SpecFlow.
      false,
    ],
    ['uncommitted-files', 'Commit or undo them, then check again.', true],
  ] as const)(
    'says in a dialog who ends the wait for the files (%s)',
    (filesWait, line, explained) => {
      renderBlocker(
        { kind: 'unavailable', reason: 'dirty-baseline', paths: ['a.ts'], count: 1 },
        'en',
        true,
        false,
        filesWait,
      );

      expect(screen.getByText(line)).toBeTruthy();
      expect(screen.queryByText('Commit or undo them, then check again.') !== null).toBe(
        filesWait === 'uncommitted-files',
      );
      expect(screen.queryByText(/^These files changed outside/) !== null).toBe(explained);
    },
  );

  it('says in a dialog that it checks again', () => {
    renderBlocker(
      { kind: 'unavailable', reason: 'dirty-baseline', paths: ['a.ts'], count: 1 },
      'en',
      true,
      true,
    );

    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Checking…' });
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('says which other workflow changes to commit from the Branch page before an agent starts', () => {
    const run = 'specs/active/s/.execution/tasks/b.yaml';
    renderBlocker({
      kind: 'unavailable',
      reason: 'owner-state-uncommitted',
      paths: [run],
      count: 1,
    });

    expect(screen.getByText('Commit the other workflow changes first')).toBeTruthy();
    expect(screen.getByText(run)).toBeTruthy();
    expect(
      screen.getByText('Commit these files in Branch → Commit, then check again.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it("shows the Engine's sentence about a missing agent profile, with Check again", () => {
    const sentence =
      'The implementer archetype names the agent profile .nevo/agents/implementer.md, which is not in this checkout. Commit it, then check again.';
    renderBlocker({ kind: 'unavailable', reason: 'profile-missing', detail: sentence });

    expect(screen.getByText('The agent cannot read its profile in this checkout')).toBeTruthy();
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('shows no holder title or session link when the checkout holder is redacted (#257)', () => {
    const { container } = renderBlocker({
      kind: 'unavailable',
      reason: 'checkout-busy',
      detail:
        "An agent is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
      holder: { kind: 'agent-working', redacted: true },
    });

    expect(screen.getByText(/An agent is already working in the checkout/)).toBeTruthy();
    expect(container.querySelector('a')).toBeNull();
    cleanup();

    const unknown = renderBlocker({
      kind: 'unavailable',
      reason: 'checkout-busy',
      detail:
        'SpecFlow cannot tell whether an agent is still running; nothing can be saved in this checkout until that is known.',
      holder: { kind: 'agent-outcome-unknown', redacted: true },
    });
    expect(
      screen.getByText(
        /SpecFlow cannot tell whether the agent that holds this checkout is still working/,
      ),
    ).toBeTruthy();
    expect(unknown.container.querySelector('a')).toBeNull();
  });
});
