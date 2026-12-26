import {
  artifactReference,
  parseArtifactAddress,
  type ArtifactAddress,
} from '@nevo/specflow-contracts/sessions';
import type { ShownArtifact } from '../artifactsPanel';

/**
 * An answer to an artifact is an ordinary message of the person: the first line links to the version
 * they answered, so the agent can read it, and the rest is exactly the text they saw.
 */
export function answerMessage(answerTo: string, shown: ShownArtifact, text: string): string {
  // As in the agent's answer, without the mark that shows the artifact in place.
  return `${answerTo}: ${artifactReference(shown).slice(1)}\n\n${text}`;
}

export interface AnswerMessage extends ArtifactAddress {
  readonly title: string;
  readonly text: string;
}

const ANSWER = /^[^[\n]{1,40}: \[((?:\\[\\[\]]|[^\\[\]\n])+)\]\(([^()\s]+)\)\n\n([\s\S]+)$/;

/** Such a message, in whatever language of the interface it was sent; `undefined` for another one. */
export function parseAnswerMessage(message: string): AnswerMessage | undefined {
  const [, title, address, text] = ANSWER.exec(message) ?? [];
  const version = parseArtifactAddress(address ?? '');

  return version && { ...version, title: title!.replace(/\\(.)/g, '$1'), text: text! };
}

/**
 * A message of the person quoted as plain text (a history line, a list): an answer names its
 * artifact by title, without the link; any other message is returned as it is.
 */
export function plainMessageText(message: string): string {
  const answer = parseAnswerMessage(message);

  // Up to the link is the "Answer to: " it was sent with.
  return answer
    ? `${message.slice(0, message.indexOf('['))}${answer.title}\n${answer.text}`
    : message;
}
