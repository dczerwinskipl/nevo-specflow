import { describe, expect, it } from 'vitest';

import {
  chooseRemote,
  hostOfRemoteUrl,
  remoteRepositoryOf,
  pushesElsewhere,
  remoteUrlsOf,
} from './remote-choice';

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

describe('remoteUrlsOf', () => {
  it('reads the fetch URLs and leaves out a remote that has none', () => {
    const listed =
      'origin\t\n' +
      'up\tC:/a b/up.git (fetch) [blob:none]\nup\tC:/a b/push.git (push)\n' +
      'gh\tgit@github.com:org/repo.git (fetch)\ngh\tgit@github.com:org/repo.git (push)\n';
    expect([...remoteUrlsOf(listed)]).toEqual([
      ['up', 'C:/a b/up.git'],
      ['gh', 'git@github.com:org/repo.git'],
    ]);
  });
});

describe('pushesElsewhere', () => {
  const https = 'https://user:secret@Example.org/org/repo.git';
  const ssh = 'git@example.org:org/repo';

  it.each<[string, string, string[], boolean]>([
    ['the same URL', https, [https], false],
    ['HTTPS and SSH of one repository', https, [ssh], false],
    ['SSH with a port and a scheme', ssh, ['ssh://git@example.org:2222/org/repo.git/'], false],
    ['one local path', 'C:/a b/origin.git', ['C:/a b/origin.git'], false],
    ['a fork on the same host', https, ['https://example.org/fork/repo.git'], true],
    ['another host', https, ['git@elsewhere.org:org/repo.git'], true],
    ['another local path', '/srv/a.git', ['/srv/b.git'], true],
    ['two URLs', https, [https, ssh], true],
    ['none', https, [], true],
  ])('%s', (_name, fetch, push, elsewhere) => {
    const other = 'fork\thttps://example.org/fork/repo.git (push)\n';
    const listed = push.map((url) => `origin\t${url} (push)\n`).join('');

    expect(pushesElsewhere(`${other}origin\t${fetch} (fetch)\n${listed}`, 'origin')).toBe(
      elsewhere,
    );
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

describe('remoteRepositoryOf', () => {
  it.each([
    ['https://user:secret@GitHub.com/org/repo.git', 'github.com', 'org/repo'],
    ['git@github.com:org/repo.git', 'github.com', 'org/repo'],
    ['ssh://git@ssh.github.com:443/org/repo.git', 'ssh.github.com', 'org/repo'],
    ['git@gitlab.com:group/sub/project.git', 'gitlab.com', 'group/sub/project'],
    ['github-work:org/repo', 'github-work', 'org/repo'],
  ])('reads %s', (url, host, path) => {
    expect(remoteRepositoryOf(url)).toEqual({ host, path });
  });

  it('has none for a local path', () => {
    expect(remoteRepositoryOf('C:/repos/origin.git')).toBeUndefined();
  });
});
