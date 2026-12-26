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
    { type: 'answer', text: 'Yes' },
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
