import type { WorkflowActor } from './model';

/** Whom the app records without a login: the person at this computer, whose name it does not know. */
const UNNAMED_LOCAL_PERSON = 'runtime:trusted-local';

/**
 * Whether two actors are the same person. The command line and the app of one installation record the
 * local person under different ids (`local:<user>`, `runtime:trusted-local`), so the unnamed one is
 * any `local` person. Two named ones are two people: a run travels between clones with Git.
 */
export function samePerson(left: WorkflowActor | undefined, right: WorkflowActor): boolean {
  if (left?.class !== 'human' || right.class !== 'human') {
    return false;
  }

  const people = [left.details, right.details];

  return (
    left.details.actorId === right.details.actorId ||
    (people.every(({ trust }) => trust === 'local') &&
      people.some(({ actorId }) => actorId === UNNAMED_LOCAL_PERSON))
  );
}
