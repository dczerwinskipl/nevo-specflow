import { describe, expect, it } from 'vitest';

import { dogfoodInstall, formatDogfoodVersion } from '../../packaging/dogfood';
import type { run } from '../../packaging/exec';
import type { packProduct } from '../../packaging/pack';

describe('dogfoodInstall', () => {
  it('smokes the local product server through start --help instead of starting it', async () => {
    const calls: { command: string; args: readonly string[] }[] = [];

    const fakePack: typeof packProduct = () =>
      Promise.resolve({
        name: '@nevo/specflow',
        version: '1.2.3',
        tarball: '/tmp/nevo-specflow-1.2.3.tgz',
      });

    const fakeRun: typeof run = (command, args) => {
      calls.push({ command, args });
      if (command === 'pnpm' && args[0] === 'bin') {
        return '/global/bin';
      }

      if (command === 'nevo-specflow' && args[0] === '--version') {
        return '1.2.3';
      }

      if (command === 'nevo-specflow' && args[0] === '--help') {
        return 'Usage: nevo-specflow [options] [command]\nCommands: start auth';
      }

      if (command === 'nevo-specflow' && args[0] === 'start' && args[1] === '--help') {
        return 'Start the Nevo SpecFlow local server';
      }

      return '';
    };

    const result = await dogfoodInstall({
      pack: fakePack,
      runCommand: fakeRun,
    });

    expect(result.checks).toEqual([
      'nevo-specflow --version -> 1.2.3',
      'nevo-specflow --help -> ok',
      'nevo-specflow start --help -> ok',
    ]);
    expect(calls).toContainEqual({
      command: 'nevo-specflow',
      args: ['start', '--help'],
    });
    expect(calls).not.toContainEqual({
      command: 'nevo-specflow',
      args: ['start'],
    });
  });

  it('formats dogfood versions with an alpha.YYYYMMDDHHmmss prerelease tag', () => {
    const stamp = formatDogfoodVersion('0.1.0-alpha.0', new Date(2027, 0, 1, 19, 1, 6));

    expect(stamp).toBe('0.1.0-alpha.20270101190106');
  });
});
