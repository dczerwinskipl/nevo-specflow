import type { WorkflowActor } from './model';

/**
 * Whether two actors are the same person. The command line and the app of one installation record the
 * local person under different ids (`local:<user>`, `runtime:trusted-local`), so two `local` ones are
 * the same: neither identity is proof of more than access to this installation.
 */
export function samePerson(left: WorkflowActor | undefined, right: WorkflowActor): boolean {
  return (
    left?.class === 'human' &&
    right.class === 'human' &&
    (left.details.actorId === right.details.actorId ||
      (left.details.trust === 'local' && right.details.trust === 'local'))
  );
}
