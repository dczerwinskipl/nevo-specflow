import { HttpClientError } from '@nevo/http-client';
import { classifyHttpError } from '../../../../api/classify';
import { sessionErrorCodes } from '../../../sessions/managed/api';

const context = { operation: 'session-reconcile', method: 'POST', codes: sessionErrorCodes };

/** The Runtime's answer to Check outcome while nothing proves that the agent stopped. */
export const stillUnknownAnswer = () =>
  classifyHttpError(
    new HttpClientError('x', {
      kind: 'http',
      status: 409,
      data: {
        error: 'session_error',
        code: 'SESSION_RECOVERY_REQUIRED',
        message: 'The agent process of this Turn is still running.',
      },
    }),
    context,
  );

/** No answer arrived. */
export const lostAnswer = () =>
  classifyHttpError(new HttpClientError('x', { kind: 'network' }), context);

/** The person may not manage the Session. */
export const forbiddenAnswer = () =>
  classifyHttpError(
    new HttpClientError('x', { kind: 'http', status: 403, data: { error: 'forbidden' } }),
    context,
  );
