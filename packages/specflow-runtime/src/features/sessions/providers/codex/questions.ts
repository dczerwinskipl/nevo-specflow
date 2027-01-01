import type { RespondInteraction } from '@nevo/specflow-contracts/sessions';
import { SessionError } from '../../errors';
import { prepareQuestionRequest } from '../question-request';
import { CodexRpcError, rpcObject } from './rpc';

function bounded(value: unknown, bytes: number): string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > bytes) {
    throw new CodexRpcError('protocol');
  }

  return value;
}

export function prepareCodexQuestions(params: Record<string, unknown>, sequence: number) {
  if (
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    sequence > 1024 ||
    params.isBlocking !== true ||
    !Array.isArray(params.questions) ||
    !params.questions.length ||
    params.questions.length > 4
  ) {
    throw new CodexRpcError('protocol');
  }

  const nativeIds = new Set<string>();
  const questions = params.questions.map((value) => {
    const native = rpcObject(value);
    // Secret collection is not part of ordinary durable conversation. Reject before
    // allocating any Work/interaction; never turn secrets into canonical answer text.
    if (native.isSecret === true) {
      throw new SessionError(
        'CAPABILITY_UNSUPPORTED',
        'Secret questions are unsupported in managed conversation.',
      );
    }

    const nativeId = bounded(native.id, 128);
    if (nativeIds.has(nativeId)) {
      throw new CodexRpcError('protocol');
    }

    nativeIds.add(nativeId);
    const prompt = bounded(native.question, 4096);
    const source = native.options ?? [];
    if (!Array.isArray(source) || source.length > 20) {
      throw new CodexRpcError('protocol');
    }

    const choices = source.map((entry, option) => {
      const choice = rpcObject(entry);

      return {
        id: String(option),
        label: bounded(choice.label, 512),
        description: bounded(choice.description, 2048),
      };
    });
    if (new Set(choices.map((choice) => choice.label)).size !== choices.length) {
      throw new CodexRpcError('protocol');
    }

    return {
      nativeId,
      interaction: {
        prompt,
        ...(typeof native.header === 'string' &&
        native.header.trim() &&
        Buffer.byteLength(native.header) <= 128
          ? { header: native.header }
          : {}),
        allowText: !choices.length || native.isOther === true,
        maxSelections: 1,
        ...(choices.length ? { options: choices } : {}),
      },
    };
  });
  const group = prepareQuestionRequest(
    'codex-question:' + sequence + ':0',
    questions.map((q) => q.interaction),
  );

  return {
    questions: group.questions,
    respond(index: number, response: RespondInteraction) {
      const answers = group.takeAnswers(index, response);

      return {
        answers: Object.fromEntries(
          questions.map((question, at) => [question.nativeId, { answers: answers[at]! }]),
        ),
      };
    },
  };
}
