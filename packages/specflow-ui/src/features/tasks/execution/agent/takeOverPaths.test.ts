import { describe, expect, it } from 'vitest';
import { agentWorkPaths } from './takeOverPaths';

const dir = 'specs/active/sso';

describe('agentWorkPaths', () => {
  it('never names SpecFlow’s own records as the agent’s work (B2)', () => {
    expect(
      agentWorkPaths(
        {
          documents: [`${dir}/overview.md`, `${dir}/.execution/specification.yaml`],
          mixed: [],
          changes: {
            documents: [`${dir}/overview.md`],
            tasks: [],
            files: ['src/app.ts'],
            state: [`${dir}/.execution/specification.yaml`, `${dir}/tasks/index.yaml`],
          },
        },
        ['src/app.ts', `${dir}/tasks/index.yaml`],
      ),
    ).toEqual([`${dir}/overview.md`, 'src/app.ts']);
  });

  it('leaves the records out by their paths when the attempt has no classification', () => {
    expect(
      agentWorkPaths({ documents: [`${dir}/.execution/run.yaml`, `${dir}/notes.md`], mixed: [] }, [
        `${dir}/specification.yaml`,
      ]),
    ).toEqual([`${dir}/notes.md`]);
  });
});
