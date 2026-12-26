import { expect, it } from 'vitest';
import { answerMessage, parseAnswerMessage, plainMessageText } from './answerMessage';

const shown = {
  artifactId: '00000000-0000-4000-8000-000000000001',
  version: 2,
  title: String.raw`Zasady [szkic] \ "wizyty" (nowe)`,
};
const text = 'Do 24 godzin.\n\n[Najwyżej](artifact:x) *2* razy.';

it('links to the version in the first line and keeps the text as it is', () => {
  const message = answerMessage('Odpowiedź na', shown, text);
  expect(message.split('\n')[0]).toBe(
    String.raw`Odpowiedź na: [Zasady \[szkic\] \\ "wizyty" (nowe)](artifact:${shown.artifactId}@2)`,
  );
  expect(parseAnswerMessage(message)).toEqual({ ...shown, text });
});

it('quotes an answer with the title in plain words and the text as it is', () => {
  expect(plainMessageText(answerMessage('Odpowiedź na', shown, text))).toBe(
    `Odpowiedź na: ${shown.title}\n${text}`,
  );
});

it.each([
  'Zwykła wiadomość',
  'Zobacz: [plik](docs/readme.md)\n\ni popraw.',
  `![Zasady](artifact:${shown.artifactId}@2)\n\ntekst`,
  `Odpowiedź na: [Zasady](artifact:${shown.artifactId}@2)`,
])('leaves another message alone: %s', (message) => {
  expect(parseAnswerMessage(message)).toBeUndefined();
  expect(plainMessageText(message)).toBe(message);
});
