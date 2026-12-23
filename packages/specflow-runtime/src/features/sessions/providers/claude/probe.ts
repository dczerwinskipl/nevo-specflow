import { randomUUID } from 'node:crypto';
import { ProviderUnavailableError } from '../unavailable';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { createInvocationScope, launchOwnedProcess, type ProviderEnvironment } from '../process';
import { claudeAnswers, object, ClaudeProtocolError } from './protocol';
import { claudeArguments, claudeModels, claudeVersion } from './discovery';
import type { Invocation } from '../driver';
import { claudeMode } from './modes';

/** Initialize without a user message: no paid inference and no invented semantic-resume evidence. */
export async function probeClaude(
  options: {
    executable: string;
    workspace: string;
    temporaryRoot: string;
    environment: ProviderEnvironment;
    secrets: readonly string[];
    signal: AbortSignal;
    selection?: Invocation['selection'];
    /** The Runtime log: a frame SpecFlow does not know came before the answer (its kind only). */
    onIgnored?: (kind: string) => void;
  },
  launch: typeof launchOwnedProcess = launchOwnedProcess,
) {
  const invocationId = randomUUID();
  const scope = await createInvocationScope(options.temporaryRoot, invocationId);
  const owner = await launch({
    ...options,
    invocationId,
    scope,
    args: claudeArguments(options.selection),
    cwd: options.workspace,
  });
  let result: { models: ProviderDescriptor['models']; version?: string } | undefined;
  let failure: unknown;
  try {
    const requestId = randomUUID();
    const answerOf = claudeAnswers(options.onIgnored);
    await owner.write(
      JSON.stringify({
        type: 'control_request',
        request_id: requestId,
        request: { subtype: 'initialize' },
      }) + '\n',
    );
    for await (const line of owner.lines()) {
      const response = answerOf(line, requestId);
      if (!response) {
        continue;
      }

      if (response.subtype !== 'success') {
        throw new ClaudeProtocolError();
      }

      const payload = object(response.response);
      const models = claudeModels(payload, claudeMode(options.selection).modeId);
      if (!models.length) {
        throw new ClaudeProtocolError();
      }

      const version = claudeVersion(payload);
      result = { models, ...(version ? { version } : {}) };
      break;
    }

    if (!result) {
      throw new ProviderUnavailableError(
        'PROBE_FAILED',
        'Claude did not complete protocol initialization.',
      );
    }
  } catch (error) {
    failure =
      error instanceof ClaudeProtocolError || error instanceof SyntaxError
        ? new ProviderUnavailableError(
            'PROTOCOL_UNSUPPORTED',
            'Claude initialization does not match the implemented protocol.',
          )
        : error;
  } finally {
    const stopped = await owner.dispose().then(
      (value) => value.process.state === 'stopped',
      () => false,
    );
    if (!stopped) {
      failure = new ProviderUnavailableError(
        'PROCESS_SETTLEMENT_UNVERIFIED',
        'Claude probe process settlement could not be verified.',
      );
    }
  }

  if (failure instanceof Error) {
    throw failure;
  }

  if (failure) {
    throw new ProviderUnavailableError('PROBE_FAILED', 'Claude initialization failed.');
  }

  if (!result) {
    throw new ProviderUnavailableError('PROBE_FAILED', 'Claude initialization is unavailable.');
  }

  return result;
}
