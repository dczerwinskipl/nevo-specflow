import { createReadHold, type ReadHold } from '../../readHold.stories-support';
import { remoteScenarios } from '../../remote/remote.stories-support';
import { PUSHED } from '../changeRequests.stories-support';

/** The branch has everything, until somebody else pushes (`push`): the next read of the remote has it. */
export function pushedWhileOpen(): {
  readonly hold: ReadHold;
  readonly push: (did?: boolean) => void;
} {
  let isPushed = false;
  const state = () => {
    const { branch, ...remote } = remoteScenarios['in-sync']();

    return Promise.resolve({
      ...remote,
      ...(branch ? { branch: isPushed ? { ...branch, remoteHead: PUSHED } : branch } : {}),
    });
  };

  return {
    hold: { ...createReadHold(), over: (of, api) => (of === 'remote' ? { ...api, state } : api) },
    push: (did = true) => {
      isPushed = did;
    },
  };
}
