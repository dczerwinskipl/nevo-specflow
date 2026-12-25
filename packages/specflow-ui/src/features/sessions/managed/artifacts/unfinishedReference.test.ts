import { describe, expect, it } from 'vitest';
import { artifactReference } from '@nevo/specflow-contracts/sessions';
import { withoutUnfinishedReference } from './unfinishedReference';

const before = 'Siatka [godzin] jest gotowa!\n\n';
const reference = artifactReference({
  artifactId: '00000000-0000-4000-8000-000000000101',
  title: 'Ekran [próba] (nowy)',
  version: 1,
});

describe('A reference in a growing answer', () => {
  it('is not shown until it is whole', () => {
    for (let length = 2; length < reference.length; length += 1) {
      expect(withoutUnfinishedReference(before + reference.slice(0, length))).toBe(before);
    }

    expect(withoutUnfinishedReference(before + reference)).toBe(before + reference);
  });

  it('leaves every other text as it is', () => {
    for (const text of [before, `${reference}\n\nDalej`, 'Zapis ![x\nnie jest obrazem', '']) {
      expect(withoutUnfinishedReference(text)).toBe(text);
    }
  });
});
