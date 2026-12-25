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

  it('is code in an open code block, and hidden again after it', () => {
    const half = reference.slice(0, -5);
    for (const code of ['```md\n', '~~~~\n~~~\n', '- Zapis:\n  ```\n']) {
      expect(withoutUnfinishedReference(code + half)).toBe(code + half);
    }

    for (const closed of [
      '```md\nkod\n```\n',
      'Kod ```w wierszu```\n',
      '```w wierszu``` dalej\n',
    ]) {
      expect(withoutUnfinishedReference(closed + half)).toBe(closed);
    }
  });

  it('leaves every other text as it is', () => {
    for (const text of [
      '![Plan](https://example.com/pl',
      '![Plan](docs/a',
      '![Plan](arte-fakt',
      before,
      `${reference}\n\nDalej`,
      'Zapis ![x\nnie jest obrazem',
      '',
    ]) {
      expect(withoutUnfinishedReference(text)).toBe(text);
    }
  });
});
