import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { createReadHold, type ReadHold } from '../../readHold.stories-support';
import { remoteScenarios } from '../../remote/remote.stories-support';
import type { ChangeRequestsApi } from '../../read-model';
import { PUSHED } from '../changeRequests.stories-support';

/** Somebody else pushes (`push`), and the host says it first: only a fetch brings the commit here. */
export function pushedAtHostFirst() {
  let isPushed = false;
  let isFetched = false;
  const fetches: unknown[] = [];
  const state = () => {
    const { branch, ...remote } = remoteScenarios['in-sync']();

    return Promise.resolve({
      ...remote,
      fetch: { at: isFetched ? '2026-01-02T00:00:00.000Z' : '2026-01-01T00:00:00.000Z' },
      ...(branch ? { branch: isFetched ? { ...branch, remoteHead: PUSHED } : branch } : {}),
    });
  };

  const fetch = async (input: unknown) => {
    fetches.push(input);
    isFetched = isPushed;

    return state();
  };

  const named = (pull: ChangeRequest): ChangeRequest =>
    isPushed ? { ...pull, headCommit: PUSHED } : pull;
  const ofHost = (api: ChangeRequestsApi): ChangeRequestsApi => ({
    ...api,
    list: async (...asked) => {
      const list = await api.list(...asked);

      return list.status === 'available'
        ? { ...list, changeRequests: list.changeRequests.map(named) }
        : list;
    },
    details: async (...asked) => {
      const details = await api.details(...asked);

      return details.status === 'available' && details.changeRequest
        ? { ...details, changeRequest: named(details.changeRequest) }
        : details;
    },
  });
  const hold: ReadHold = {
    ...createReadHold(),
    over: (of, api) =>
      of === 'remote'
        ? { ...api, state, fetch }
        : of === 'pulls'
          ? { ...api, ...ofHost(api as unknown as ChangeRequestsApi) }
          : api,
  };

  return {
    hold,
    fetches,
    push: () => {
      isPushed = true;
    },
  };
}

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
