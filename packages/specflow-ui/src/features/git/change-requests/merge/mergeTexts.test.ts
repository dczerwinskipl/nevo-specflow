import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { expect, it } from 'vitest';
import { changeRequestScenarios } from '../changeRequests.stories-support';
import { factOf } from './mergeTexts';

const [{ ci, merge }] = changeRequestScenarios['none-required'].changeRequests as [ChangeRequest];

it.each([
  [false, 'notRequired'],
  // The host reads the rules anew: its result above can still be of required checks.
  [true, 'unfinished'],
])('says that CI is not required only when no check is (required: %s)', (required, text) => {
  const github = { id: 'github', name: 'GitHub', term: 'pull-request' } as const;
  expect(factOf(merge!, github, { ...ci!, required }).detail?.key).toBe(
    `git.changeRequests.merge.allowedCi.${text}`,
  );
});
