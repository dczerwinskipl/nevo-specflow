import { DefinitionSettingsSchema } from '@nevo/specflow-contracts/settings';
import { Value } from 'typebox/value';
import { expect, it } from 'vitest';

import { definitionSettings } from './definitions';

it('keeps a problem within the contract when hiding a credential makes its message longer', () => {
  const settings = definitionSettings({
    workflows: [],
    specificationArchetypes: [],
    taskTypes: [],
    documentTypes: [],
    agentArchetypes: [],
    problems: [
      {
        source: 'workflow/small.yaml',
        code: 'schema-invalid',
        severity: 'error',
        message: 'https://a:b@host '.padEnd(300, 'x'),
      },
    ],
    problemsTruncated: false,
  });

  expect(Value.Check(DefinitionSettingsSchema, settings)).toBe(true);
  expect(JSON.stringify(settings)).not.toContain('a:b@');
});
