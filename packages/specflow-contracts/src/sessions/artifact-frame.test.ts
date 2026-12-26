import { expect, it } from 'vitest';
import { ArtifactFrameLimits, parseArtifactFrameMessage } from './artifact-frame';

it('takes only the known messages of a frame, within the limits', () => {
  const { size, errorDetail } = ArtifactFrameLimits;
  expect(parseArtifactFrameMessage({ type: 'size', height: 120.5, width: 0, more: 1 })).toEqual({
    type: 'size',
    height: 120.5,
    width: 0,
  });
  expect(parseArtifactFrameMessage({ type: 'size', height: 1e9, width: 1e9 })).toEqual({
    type: 'size',
    height: size,
    width: size,
  });
  expect(
    parseArtifactFrameMessage({ type: 'error', reason: 'script', detail: 'a'.repeat(1000) }),
  ).toEqual({ type: 'error', reason: 'script', detail: 'a'.repeat(errorDetail) });
  expect(parseArtifactFrameMessage({ type: 'escape' })).toEqual({ type: 'escape' });

  for (const other of [
    null,
    'size',
    [],
    { type: 'answer' },
    { type: 'answer', text: 5 },
    { type: 'size', height: 0, width: 10 },
    { type: 'size', height: NaN, width: 10 },
    { type: 'size', height: 10, width: Infinity },
    { type: 'size', height: '10', width: 10 },
    { type: 'size', height: 10 },
    { type: 'error', reason: 'other', detail: 'a' },
    { type: 'error', reason: 'script', detail: {} },
  ]) {
    expect(parseArtifactFrameMessage(other)).toBeUndefined();
  }
});

it.each([
  ['the text itself', 'Do 24 godzin,\n\tnajwyżej 2 razy.', 'Do 24 godzin,\n\tnajwyżej 2 razy.'],
  [
    'one kind of line break, one empty line',
    ' a\r\nb\rc\u2028d\n \u00a0\n\n\n  e \n',
    'a\nb\nc\nd\n\n  e',
  ],
  [
    'nothing that is not seen',
    'a\u0000\u001b\u200b\u202eb\u2066\ufeff\u00ad\u3164c\u{e0041}',
    'abc',
  ],
  [
    'no empty lines of blank signs',
    `Tak.\n${'\u2800\n'.repeat(60)}Nie.${'\u00a0'.repeat(3)}5\u00a0zł`,
    'Tak.\n\nNie.   5 zł',
  ],
  ['nothing for only such characters', ' \u200b\n', ''],
  ['the longest', 'a'.repeat(ArtifactFrameLimits.answer), 'a'.repeat(ArtifactFrameLimits.answer)],
  ['nothing for a longer one', 'a'.repeat(ArtifactFrameLimits.answer + 1), ''],
])('gives an answer as the person sees it: %s', (_what, text, seen) => {
  expect(parseArtifactFrameMessage({ type: 'answer', text })).toEqual({
    type: 'answer',
    text: seen,
  });
});
