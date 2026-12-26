import { message, useMessage, type Message } from '../i18n/message';
import type { ApiError } from './ApiError';

/**
 * User-facing copy of a classified failure: chosen by kind, or by code where the person can act on
 * the cause; never taken from the server.
 */
export function apiErrorMessage(error: ApiError): { title: Message; description: Message } {
  if (error.code === 'WORKFLOW_STATE_CORRUPT') {
    return {
      title: message('apiErrors.workflowStateCorrupt.title'),
      description: message('apiErrors.workflowStateCorrupt.description'),
    };
  }

  return {
    title: message(`apiErrors.kind.${error.kind}.title`),
    description: message(`apiErrors.kind.${error.kind}.description`),
  };
}

/** Hook form of {@link apiErrorMessage}. */
export function useApiErrorMessage(error: ApiError): { title: string; description: string } {
  const say = useMessage();
  const { title, description } = apiErrorMessage(error);

  return { title: say(title), description: say(description) };
}
