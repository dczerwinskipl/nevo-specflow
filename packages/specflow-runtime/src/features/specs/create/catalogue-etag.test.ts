import type { ArchetypeCatalogue, DefinitionProblem } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { catalogueEtag } from './catalogue-etag';

const base: ArchetypeCatalogue = { revision: 'abc', documentTypes: [], archetypes: [] };
const problem = (message: string): DefinitionProblem => ({
  source: 'document-type/x.yaml',
  code: 'yaml-invalid',
  severity: 'error',
  message,
});

describe('catalogueEtag', () => {
  it('is the revision when there is nothing to report', () => {
    expect(catalogueEtag(base)).toBe('"abc"');
    expect(catalogueEtag({ ...base, problems: [] })).toBe('"abc"');
  });

  it('changes with the problems although the revision does not', () => {
    const one = catalogueEtag({ ...base, problems: [problem('one')] });
    const other = catalogueEtag({ ...base, problems: [problem('other')] });
    expect(one).not.toBe('"abc"');
    expect(one).not.toBe(other);
    expect(catalogueEtag({ ...base, problems: [problem('one')] })).toBe(one);
  });

  it('changes with truncation and with an unstable read', () => {
    const plain = catalogueEtag({ ...base, problems: [problem('one')] });
    expect(
      catalogueEtag({ ...base, problems: [problem('one')], problemsTruncated: true }),
    ).not.toBe(plain);
    expect(catalogueEtag({ ...base, unstableRead: true })).not.toBe('"abc"');
  });
});

describe('catalogueEtag first steps', () => {
  const withStep = (title: string, agent = true): ArchetypeCatalogue => ({
    ...base,
    archetypes: [
      {
        id: 'feature',
        version: 1,
        title: 'Feature',
        description: 'd',
        useWhen: 'u',
        requirements: [],
        documents: [],
        firstStep: { id: 'first', title, agent },
      },
    ],
  });

  it('changes with the first step although the revision does not', () => {
    const tag = catalogueEtag(withStep('One'));
    expect(tag).not.toBe('"abc"');
    expect(catalogueEtag(withStep('One'))).toBe(tag);
    expect(catalogueEtag(withStep('Other'))).not.toBe(tag);
    expect(catalogueEtag(withStep('One', false))).not.toBe(tag);
  });
});
