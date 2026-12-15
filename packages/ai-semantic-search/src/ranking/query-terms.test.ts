import { describe, expect, it } from 'vitest';

import { filterLexicalQueryTerms } from './query-terms';
import { tokenize } from './tokenize';

describe('filterLexicalQueryTerms', () => {
  it('strips leading question frames and possessive emphasis bigrams', () => {
    expect(filterLexicalQueryTerms(tokenize('how do I write my own handler'))).toEqual([
      'write',
      'handler',
    ]);
    expect(filterLexicalQueryTerms(tokenize('How can I configure your own endpoint?'))).toEqual([
      'configure',
      'endpoint',
    ]);
    expect(filterLexicalQueryTerms(tokenize('Jak mogę napisać swój własny handler?'))).toEqual([
      'napisac',
      'handler',
    ]);
  });

  it('preserves domain, configuration, contrast and negation terms outside question frames', () => {
    expect(filterLexicalQueryTerms(tokenize('own vs any session policy'))).toEqual([
      'own',
      'vs',
      'any',
      'session',
      'policy',
    ]);
    expect(filterLexicalQueryTerms(tokenize('custom vs default handler'))).toEqual([
      'custom',
      'vs',
      'default',
      'handler',
    ]);
    expect(filterLexicalQueryTerms(tokenize('handler without transaction'))).toEqual([
      'handler',
      'without',
      'transaction',
    ]);
    expect(filterLexicalQueryTerms(tokenize('can execute task'))).toEqual([
      'can',
      'execute',
      'task',
    ]);
    expect(filterLexicalQueryTerms(tokenize('handler not registered'))).toEqual([
      'handler',
      'not',
      'registered',
    ]);
  });

  it('never alters single-word queries and falls back when every token is filtered', () => {
    expect(filterLexicalQueryTerms(tokenize('the'))).toEqual(['the']);
    expect(filterLexicalQueryTerms(tokenize('how'))).toEqual(['how']);
    expect(filterLexicalQueryTerms(tokenize('how do I'))).toEqual(['how', 'do', 'i']);
    expect(filterLexicalQueryTerms(tokenize(''))).toEqual([]);
  });
});
