import { TurnStopSchema } from '@nevo/specflow-contracts/sessions';
import { Value } from 'typebox/value';
import { expect, it } from 'vitest';
import { turnStop } from './stop';

it('keeps only a version as the CLI version', () => {
  for (const cliVersion of ['2.1.355', '0.167.0-alpha.3.2']) {
    expect(turnStop('unknown', undefined, { cliVersion })).toEqual({ by: 'unknown', cliVersion });
  }

  for (const cliVersion of ['someone@example.com', '1.2.3 token', '1.2']) {
    expect(turnStop('unknown', undefined, { cliVersion })).toEqual({ by: 'unknown' });
  }
});

it('records a stop the store accepts, whatever names it was given', () => {
  const stop = turnStop('specflow', 'It sent\u0000' + 'x'.repeat(5000), {
    lastMethod: 'a method with content',
    cliVersion: 'built by someone',
    exit: { code: 1, signal: null },
  });
  expect(Value.Check(TurnStopSchema, stop)).toBe(true);
  expect(stop).toEqual({
    by: 'specflow',
    detail: expect.stringMatching(/^It sent x{1016}$/u) as string,
    exit: { code: 1, signal: null },
  });
});
