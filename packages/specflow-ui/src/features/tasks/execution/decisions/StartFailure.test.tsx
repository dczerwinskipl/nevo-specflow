import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import { ApiError } from '../../../../api';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { StartFailure } from './StartFailure';

const said = (code: string | undefined, details?: object) =>
  renderToStaticMarkup(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <StartFailure
        specId="sso"
        error={
          new ApiError({
            kind: code ? 'conflict' : 'network',
            operation: 'notes.carryOut',
            outcome: code ? 'not-applied' : 'unknown',
            retryable: false,
            ...(code ? { status: 409, code } : {}),
            cause: new HttpClientError(
              'no',
              code
                ? { kind: 'http', status: 409, data: { error: code, details } }
                : { kind: 'network' },
            ),
          })
        }
      />
    </LocalizationProvider>,
  );
const unavailable = (agent: object) =>
  said('WORKFLOW_AGENT_UNAVAILABLE', { agent: { kind: 'unavailable', ...agent } });

it.each([
  [unavailable({ reason: 'checkout-busy' }), 'Another agent works in this checkout'],
  [unavailable({ reason: 'agent-limit' }), 'As many agents as the project allows are working'],
  [
    unavailable({ reason: 'provider-not-ready', cause: 'provider-limit' }),
    'This agent reached its usage limit',
  ],
  [unavailable({ reason: 'provider-not-ready', detail: 'Sign in first.' }), 'Sign in first.'],
  [unavailable({ reason: 'provider-not-chosen' }), 'Choose an agent and a model.'],
  [said('WORKFLOW_NOTE_STATE_INVALID'), 'This decision no longer waits for an agent.'],
  [said('WORKFLOW_SPECIFICATION_BUSY'), 'The specification is busy with another change.'],
  [said('WORKFLOW_INTERNAL'), 'Try again.'],
])('says that the agent did not start, and why', (markup, why) => {
  expect(markup).toContain('The agent did not start');
  expect(markup).toContain(why);
  expect(markup).not.toMatch(/note/i);
});

it('says after a lost answer that pressing again is safe', () => {
  expect(said(undefined)).toContain('The agent may have started');
  expect(said(undefined)).toContain('A second agent will not start.');
});
