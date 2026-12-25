// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { TakeOverDialog } from './TakeOverDialog';

it.each([
  ['en', true, 'The agent’s session no longer exists, so there is nothing to read.'],
  ['en', false, 'The agent’s session stays open to read; it no longer works on this step.'],
  ['pl', true, 'Sesja agenta już nie istnieje, więc nie ma czego czytać.'],
  ['pl', false, 'Sesja agenta zostaje otwarta do czytania; nie pracuje już nad tym krokiem.'],
] as const)('speaks of a Session whose title is not known (%s, gone: %s)', (locale, gone, text) => {
  const i18n = createSpecFlowI18n(locale);
  render(
    <LocalizationProvider instance={i18n}>
      <TakeOverDialog
        open
        onOpenChange={() => undefined}
        stepTitle="Implementation"
        nextAttempt={2}
        paths={[]}
        session={
          <a href="#s">{i18n.t('workflowExecution.agentAttempt.takeOverDialog.agentSession')}</a>
        }
        sessionNamed={false}
        sessionGone={gone}
        pending={false}
        error={null}
        onConfirm={() => undefined}
      />
    </LocalizationProvider>,
  );

  expect(screen.getByRole('dialog').textContent).toContain(text);
  // Said only of an attempt nothing here knows the start of.
  expect(screen.getByRole('dialog').textContent).not.toMatch(/another clone|innym klonie/);
});
