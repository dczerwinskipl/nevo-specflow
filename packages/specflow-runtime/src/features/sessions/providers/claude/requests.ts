import type { RespondInteraction } from '@nevo/specflow-contracts/sessions';
import type { QuestionItem } from '../../interactions/question-answers';
import { providerMessageBytes } from '../driver';
import { prepareQuestionRequest } from '../question-request';
import { ClaudeProtocolError, identifier, object } from './protocol';

/** Literal caller text must not invoke slash commands or native @path/MCP expansion.
 * Supported by Claude >=2.1.248; certification must bind the installed executable.
 */
export function claudeUserMessage(message: string, sessionId: string, uuid?: string) {
  identifier(sessionId);
  if (uuid !== undefined) {
    identifier(uuid);
  }

  if (!message.trim() || Buffer.byteLength(message) > providerMessageBytes) {
    throw new ClaudeProtocolError();
  }

  return {
    type: 'user',
    session_id: sessionId,
    client_composed: true,
    // Echoed back with `isReplay` once Claude takes it (`--replay-user-messages`).
    ...(uuid !== undefined ? { uuid } : {}),
    message: { role: 'user', content: message },
    parent_tool_use_id: null,
  } as const;
}

interface Question {
  interaction: QuestionItem;
  native: {
    question: string;
    header?: string;
    multiSelect: boolean;
    options: { label: string; description?: string }[];
  };
}
function boundedText(value: unknown, bytes: number): string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > bytes) {
    throw new ClaudeProtocolError();
  }

  return value;
}

/** One native request becomes one canonical interaction with all its questions. This pure mapping
 * retains only bounded question data, never a permission policy or arbitrary tool input.
 */
export function prepareClaudeQuestion(frame: unknown) {
  const envelope = object(frame);
  if (envelope.type !== 'control_request') {
    throw new ClaudeProtocolError();
  }

  const requestId = identifier(envelope.request_id);
  const request = object(envelope.request);
  if (request.subtype !== 'can_use_tool') {
    throw new ClaudeProtocolError();
  }

  const deny = {
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: requestId,
      response: {
        behavior: 'deny',
        message: 'This operation is outside the allowed Session capabilities.',
      },
    },
  } as const;
  if (request.tool_name !== 'AskUserQuestion') {
    return { kind: 'denied' as const, response: deny };
  }

  const toolId = identifier(request.tool_use_id);
  const input = object(request.input);
  if (!Array.isArray(input.questions) || input.questions.length < 1 || input.questions.length > 4) {
    throw new ClaudeProtocolError();
  }

  if (Buffer.byteLength(JSON.stringify(input)) > 24 * 1024) {
    throw new ClaudeProtocolError();
  }

  const questions: Question[] = input.questions.map((value) => {
    const question = object(value);
    const nativeText = boundedText(question.question, 4096);
    if (question.multiSelect !== undefined && typeof question.multiSelect !== 'boolean') {
      throw new ClaudeProtocolError();
    }

    if (
      !Array.isArray(question.options) ||
      question.options.length < 1 ||
      question.options.length > 20
    ) {
      throw new ClaudeProtocolError();
    }

    const options = question.options.map((option, index) => {
      const entry = object(option);

      return {
        id: String(index),
        label: boundedText(entry.label, 512),
        ...(entry.description === undefined
          ? {}
          : { description: boundedText(entry.description, 2048) }),
      };
    });
    if (new Set(options.map((option) => option.label)).size !== options.length) {
      throw new ClaudeProtocolError();
    }

    return {
      interaction: {
        ...(question.header === undefined ? {} : { header: boundedText(question.header, 128) }),
        prompt: nativeText,
        allowText: true,
        maxSelections: question.multiSelect ? options.length : 1,
        options,
      },
      native: {
        question: nativeText,
        ...(question.header === undefined ? {} : { header: boundedText(question.header, 128) }),
        multiSelect: question.multiSelect === true,
        options: options.map(({ label, description }) => ({
          label,
          ...(description === undefined ? {} : { description }),
        })),
      },
    };
  });
  if (new Set(questions.map((question) => question.native.question)).size !== questions.length) {
    throw new ClaudeProtocolError();
  }

  const group = prepareQuestionRequest(
    'question:' + requestId + ':0',
    questions.map((q) => q.interaction),
  );

  return {
    kind: 'questions' as const,
    requestId,
    toolId,
    questions: group.questions,
    respond(index: number, response: RespondInteraction) {
      const answers = group.takeAnswers(index, response);

      return {
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: {
            behavior: 'allow',
            updatedInput: {
              questions: questions.map((question) => question.native),
              answers: Object.fromEntries(
                questions.map((question, at) => [
                  question.native.question,
                  answers[at]!.join(', '),
                ]),
              ),
            },
          },
        },
      } as const;
    },
  };
}
