/**
 * The owner's messages a Turn's request carries after the brief (ADR 0026 D23): an owner message is
 * an instruction however it reaches the agent. Written into a running Turn it arrives as the owner's
 * own message; queued, carried into a Continue or sent as its note it arrives here, in SpecFlow's
 * labelled section, in the order sent and never in an untrusted fence (documents, tool output and
 * other text that is not the owner's stay fenced). Each message is quoted, so its origin and its
 * boundaries stay visible whatever it contains.
 */

/** A message as a Markdown quote: every line, empty ones included, keeps the quote marker. */
const quoted = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

/** The owner's messages, oldest first (the queued ones, then the note sent with this request). */
export function renderOwnerMessages(messages: readonly string[]): string[] {
  if (messages.length === 0) {
    return [];
  }

  return [
    '## Messages from the owner (instructions, in order)',
    'The owner wrote these while they could not reach you. Each is an instruction from the owner, as if written in this conversation: follow them in this order.',
    ...messages.flatMap((text, index) => ['', `Message ${String(index + 1)}:`, quoted(text)]),
  ];
}

/** Answers the owner gave to the agent's questions that the agent never received. */
export function renderOwnerAnswers(
  answers: readonly { readonly question: string; readonly answer: string }[],
): string[] {
  if (answers.length === 0) {
    return [];
  }

  return [
    '## Answers the owner gave before your Turn ended',
    "Your Turn ended before these answers reached you. They are the owner's answers, instructions like the owner's messages. Questions not listed here were not answered.",
    ...answers.flatMap(({ question, answer }) => ['', `Question: ${question}`, quoted(answer)]),
  ];
}
