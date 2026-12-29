import { describe, expect, it } from 'vitest';

import { coAuthorsOf, type Commits } from './squash';

const person = (name: string, login?: string) => ({
  name,
  email: `${name.toLowerCase()}@example.com`,
  user: login === undefined ? null : { login },
});
const commit = (oid: string, parents: readonly string[], ...authors: object[]) => ({
  commit: {
    oid,
    parents: { nodes: parents.map((parent) => ({ oid: parent })) },
    authors: { nodes: authors },
  },
});
const names = (commits: readonly object[], merged: readonly string[] = [], author?: string) =>
  coAuthorsOf(commits as Commits, new Set(merged), author).map(({ name }) => name);

describe('the co-authors of a squash commit', () => {
  it('are everybody in the commits but the author of the pull request and the Engine', () => {
    const engine = { name: 'Nevo SpecFlow Engine', email: 'engine@nevo.invalid', user: null };
    const commits = [
      commit('1', ['0'], person('Owner', 'demo-dev'), person('Claude')),
      commit('2', ['1'], person('Ann', 'ann'), engine),
    ];

    expect(names(commits, [], 'Demo-Dev')).toEqual(['Claude', 'Ann']);
    expect(names(commits)).toEqual(['Owner', 'Claude', 'Ann']);
  });

  it('are only the ones since the last merged pull request', () => {
    // 2 was merged as a squash S, 3 brings it into the branch, 4 is new.
    const commits = [
      commit('1', ['0'], person('Ann')),
      commit('2', ['1'], person('Bob')),
      commit('3', ['2', 'S'], person('Cid')),
      commit('4', ['3'], person('Dan')),
    ];

    expect(names(commits, ['2'])).toEqual(['Cid', 'Dan']);
    // It is not one of these commits: the branch was written anew.
    expect(names(commits, ['9'])).toEqual(['Ann', 'Bob', 'Cid', 'Dan']);
  });
});
