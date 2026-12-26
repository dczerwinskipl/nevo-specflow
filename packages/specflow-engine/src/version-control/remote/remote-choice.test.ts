import { describe, expect, it } from 'vitest';

import { chooseRemote, hostOfRemoteUrl } from './remote-choice';

describe('chooseRemote', () => {
  it.each([
    ['the one the integration branch tracks', ['origin', 'upstream'], 'upstream', 'upstream'],
    ['origin when nothing is tracked', ['fork', 'origin'], undefined, 'origin'],
    ['origin when the branch tracks a local branch', ['fork', 'origin'], '.', 'origin'],
    ['origin when the tracked remote is gone', ['origin'], 'upstream', 'origin'],
    ['the only one', ['github'], undefined, 'github'],
    ['none of several without origin', ['a', 'b'], undefined, undefined],
    ['none without a remote', [''], undefined, undefined],
    ['none that would read as an option', ['--upload-pack=x'], '--upload-pack=x', undefined],
  ])('chooses %s', (_name, configured, tracked, chosen) => {
    expect(chooseRemote(configured, tracked)).toBe(chosen);
  });
});

describe('hostOfRemoteUrl', () => {
  it.each([
    ['https://user:secret@github.com/org/repo.git', 'github.com'],
    ['ssh://git@git.example.org:2222/repo.git', 'git.example.org'],
    ['git@github.com:org/repo.git', 'github.com'],
    ['C:/repos/origin.git', undefined],
    ['C:\\repos\\origin.git', undefined],
    ['file:///srv/origin.git', undefined],
    ['/srv/a:b/origin.git', undefined],
    ['ext::sh -c x', undefined],
  ])('reads %s as %s', (url, host) => {
    expect(hostOfRemoteUrl(url)).toBe(host);
  });
});
