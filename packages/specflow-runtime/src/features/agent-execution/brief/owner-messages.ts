import type { BriefSection } from './render';
import { oneLine } from './text';

/**
 * The owner's messages a Turn's request carries after the brief (ADR 0026 D23): an owner message is
 * an instruction however it reaches the agent. Written into a running Turn it arrives as the owner's
 * own message; queued, carried into a Continue or sent with the request as its note it arrives here,
 * in SpecFlow's labelled section, in the order sent and never in an untrusted fence (documents, tool
 * output and other text that is not the owner's stay fenced). Each message is quoted, so its origin
 * and its boundaries stay visible whatever it contains.
 */

/** A message as a Markdown quote: every line, empty ones included, keeps the quote marker. */
const quoted = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

/**
 * The owner's messages, oldest first: the ones that waited while the agent could not read them
 * (`queued`), then the note sent with this request, each labelled by how it reached the agent.
 */
export function renderOwnerMessages(messages: {
  readonly queued: readonly string[];
  readonly note?: string;
}): BriefSection | undefined {
  const all = [
    ...messages.queued.map((text) => ({ text, how: 'written while you could not read it' })),
    ...(messages.note !== undefined
      ? [{ text: messages.note, how: 'sent with this request' }]
      : []),
  ];
  if (all.length === 0) {
    return undefined;
  }

  return {
    id: 'owner-messages',
    lines: [
      '## Messages from the owner (instructions, in order)',
      'Each is an instruction from the owner, as if written in this conversation: follow them in this order.',
      ...all.flatMap(({ text, how }, index) => [
        '',
        `Message ${String(index + 1)} (${how}):`,
        quoted(text),
      ]),
    ],
  };
}

/** An answer the owner gave to one of the agent's questions: the options chosen, the text typed. */
export interface OwnerAnswer {
  /** The agent's own question. */
  readonly question: string;
  /** The labels of the options the owner chose, among those the agent offered. */
  readonly chosen: readonly string[];
  /** What the owner typed, if anything. */
  readonly text?: string;
}

/**
 * Answers the owner gave to the agent's questions that the agent never received. The question and
 * the option labels are the agent's own words, shown as such on one line each; only what the owner
 * typed is an instruction, quoted like a message.
 */
export function renderOwnerAnswers(answers: readonly OwnerAnswer[]): BriefSection | undefined {
  if (answers.length === 0) {
    return undefined;
  }

  return {
    id: 'owner-answers',
    lines: [
      '## Answers the owner gave before your Turn ended',
      "Your Turn ended before these answers reached you. The chosen options are ones you offered; what the owner wrote is an instruction, like the owner's messages. Questions not listed here were not answered.",
      ...answers.flatMap(({ question, chosen, text }) => [
        '',
        `Your question: ${oneLine(question)}`,
        ...(chosen.length > 0
          ? [`The owner chose (from your options): ${chosen.map(oneLine).join(', ')}`]
          : []),
        ...(text !== undefined && text !== '' ? ['The owner wrote:', quoted(text)] : []),
      ]),
    ],
  };
}
