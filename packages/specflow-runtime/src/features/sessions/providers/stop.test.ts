import { TurnStopSchema } from '@nevo/specflow-contracts/sessions';
import { Value } from 'typebox/value';
import { expect, it } from 'vitest';
import { turnStop } from './stop';

it('records a stop the store accepts, whatever names it was given', () => {
  const stop = turnStop('specflow', 'It sent\u0000' + 'x'.repeat(5000), {
    lastMethod: 'a method with content',
    cliVersion: 'v'.repeat(500),
    exit: { code: 1, signal: null },
  });
  expect(Value.Check(TurnStopSchema, stop)).toBe(true);
  expect(stop).toEqual({
    by: 'specflow',
    detail: expect.stringMatching(/^It sent x{1016}$/u) as string,
    exit: { code: 1, signal: null },
  });
});
