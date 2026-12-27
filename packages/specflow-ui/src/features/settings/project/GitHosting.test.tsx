// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitHostingSettings } from '@nevo/specflow-contracts/settings';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { SettingFilesProvider } from '../parts/SettingOrigin';
import { GitHosting } from './GitHosting';
import { hostingStates } from './gitHosting.stories-support';

afterEach(cleanup);

const files = { project: '.nevo/config.yaml', local: '.nevo/local/config.yaml' };
const show = (hosting: GitHostingSettings) =>
  render(
    <StoryLocalization>
      <SettingFilesProvider value={files}>
        <GitHosting hosting={hosting} files={files} />
      </SettingFilesProvider>
    </StoryLocalization>,
  );
/** Every row in order: its name, its value with the help, and the level in use. */
const rows = () =>
  screen.queryAllByRole('term').map((term) => {
    const [value, origin] = [...term.parentElement!.querySelectorAll('dd')];

    return [term.textContent, value?.textContent, origin?.textContent];
  });

describe('GitHosting', () => {
  it.each([
    [
      'signed-in',
      [
        ['Provider', 'GitHub', 'SpecFlow'],
        ['Server', 'github.com', 'SpecFlow'],
        ['Sign-in', 'GitHub CLI', 'SpecFlow'],
      ],
    ],
    [
      'signed-out',
      [
        ['Provider', 'GitHub', 'SpecFlow'],
        ['Server', 'github.com', 'SpecFlow'],
        ['Sign-in', 'Not signed in', 'SpecFlow'],
      ],
    ],
    [
      'variable-set',
      [
        ['Provider', 'GitHub', 'Project'],
        ['Server', 'git.example.com', 'Project'],
        ['Sign-in', 'COMPANY_GITHUB_TOKENVariable set', 'Local'],
      ],
    ],
    [
      'variable-missing',
      [
        ['Provider', 'GitHub', 'Project'],
        ['Server', 'git.example.com', 'Project'],
        ['Sign-in', 'COMPANY_GITHUB_TOKENVariable not set', 'Local'],
      ],
    ],
    [
      'unknown',
      [
        ['Provider', 'Not recognised', 'SpecFlow'],
        ['Server', 'git.example.com', 'SpecFlow'],
      ],
    ],
    [
      'unsupported',
      [
        ['Provider', 'GitLabNot supported yet', 'SpecFlow'],
        ['Server', 'gitlab.com', 'SpecFlow'],
      ],
    ],
    ['off', [['Provider', 'Off', 'Project']]],
    ['no-remote', []],
  ] as const)('shows the host when it is %s', (state, expected) => {
    show(hostingStates[state]);
    expect(rows()).toEqual(expected);
  });

  it('keeps a provider somebody set in a project without a remote', () => {
    show({
      ...hostingStates['no-remote'],
      provider: { value: 'github', source: 'project' },
    });
    expect(rows()).toEqual([['Provider', 'GitHub', 'Project']]);
  });

  it('says what to add for a server nobody named, and how to sign in, only when opened', async () => {
    show(hostingStates.unknown);
    expect(screen.queryByText('Add to .nevo/config.yaml:')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Provider, source: SpecFlow' }));
    expect(await screen.findByText('Add to .nevo/config.yaml:')).toBeTruthy();
    expect(screen.getByText(/provider: github/)).toBeTruthy();
    // A host of the remote is no built-in value.
    expect(screen.queryByText('Built-in default')).toBeNull();
    cleanup();

    show(hostingStates['signed-out']);
    fireEvent.click(screen.getByRole('button', { name: 'Sign-in, source: SpecFlow' }));
    expect(await screen.findByText('gh auth login --hostname github.com')).toBeTruthy();
  });
});
