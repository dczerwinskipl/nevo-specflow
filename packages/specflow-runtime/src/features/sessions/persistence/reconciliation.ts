import type { StoreDatabase } from './database';
import type {
  EffectRecoveryCandidate,
  EffectReconciliation,
  StoreCommand,
  StoredTurn,
} from './protocol';
import { decode, fail } from './encoding';
import { validateDriverFact } from '../providers/facts';
import { parseProcessIdentity } from '../providers/process/process-identity';
import type { createRequestJournal } from './requests';

type Reconcile = Extract<StoreCommand, { op: 'reconcile-effect' }>;
interface Dependencies extends StoreDatabase, ReturnType<typeof createRequestJournal> {
  turn(this: void, id: string, sessionId: string): StoredTurn;
  applyFact(
    this: void,
    command: Extract<StoreCommand, { op: 'fact' }>,
    effectVerified?: boolean,
  ): boolean;
}
export function createEffectReconciliation(db: Dependencies) {
  function candidates(
    c: Extract<StoreCommand, { op: 'effect-candidates' }>,
  ): EffectRecoveryCandidate[] {
    const rows = db.all(
      `SELECT id,session,data FROM turns WHERE state!='terminal'
      AND (json_extract(data,'$.effectBinding') IS NOT NULL
        OR json_extract(data,'$.nativeProcess') IS NOT NULL)
      AND (? IS NULL OR session=?) AND (? IS NULL OR id=?) AND session>?
      ORDER BY session LIMIT 40`,
      c.sessionId ?? null,
      c.sessionId ?? null,
      c.turnId ?? null,
      c.turnId ?? null,
      c.afterSession ?? '',
    );

    return rows.map((row) => {
      const turn = decode<StoredTurn>(row);
      if (turn.effectBinding !== undefined && !/^[0-9a-f]{64}$/.test(turn.effectBinding)) {
        return fail('SESSION_RECOVERY_REQUIRED', 'Execution binding evidence is invalid.');
      }

      const nativeProcess =
        turn.nativeProcess === undefined ? undefined : parseProcessIdentity(turn.nativeProcess);
      if (turn.nativeProcess !== undefined && !nativeProcess) {
        return fail('SESSION_RECOVERY_REQUIRED', 'Native process evidence is invalid.');
      }

      const context = db.get(
        'SELECT dispatched,workspace FROM provider_contexts WHERE session=?',
        String(row.session),
      );
      const session = decode<{ nativeWorkspaceIdentity?: string }>(
        db.get('SELECT data FROM sessions WHERE id=?', String(row.session)),
      );

      return {
        sessionId: String(row.session),
        turnId: String(row.id),
        invocationId: turn.invocationId,
        ...(turn.effectBinding !== undefined ? { binding: turn.effectBinding } : {}),
        nativeDispatched: Number(context?.dispatched) === 1,
        workspace: String(context?.workspace ?? ''),
        ...(session.nativeWorkspaceIdentity
          ? { workspaceIdentity: session.nativeWorkspaceIdentity }
          : {}),
        ...(nativeProcess ? { nativeProcess } : {}),
      };
    });
  }

  function reconcile(c: Reconcile): EffectReconciliation {
    const scope = c.sessionId + ':' + c.turnId,
      input = { requestId: c.requestId };
    const previous = db.request(c.actor, 'reconcile', scope, c.requestId, input);
    if (previous) {
      return { ...(previous as EffectReconciliation), replayed: true };
    }

    const turn = db.turn(c.turnId, c.sessionId);
    if (turn.invocationId !== c.invocationId || turn.effectBinding !== c.binding) {
      fail(
        'SESSION_RECOVERY_REQUIRED',
        'Execution receipt belongs to another invocation or binding.',
      );
    }

    if (c.source === 'native-stopped' && (!turn.nativeProcess || c.outcome !== 'interrupted')) {
      fail('SESSION_RECOVERY_REQUIRED', 'Native-stop evidence does not belong to this Turn.');
    }

    const context = db.get(
      'SELECT confirmed,dispatched FROM provider_contexts WHERE session=?',
      c.sessionId,
    );
    if (
      !context ||
      (c.source === 'not-dispatched' && Number(context.dispatched) !== 0) ||
      (c.outcome === 'completed' &&
        (Number(context.confirmed) !== 1 || Number(context.dispatched) !== 1))
    ) {
      fail(
        'SESSION_RECOVERY_REQUIRED',
        'Native dispatch/correlation evidence contradicts recovery.',
      );
    }

    if (turn.summary.state === 'terminal') {
      if (turn.summary.outcome !== c.outcome) {
        fail('SESSION_RECOVERY_REQUIRED', 'Canonical outcome contradicts the execution receipt.');
      }

      return { turnId: c.turnId, outcome: turn.summary.outcome, reconciled: false };
    }

    // Native-stop evidence proves only that the process is gone. Who ended it is what the driver
    // recorded when it lost the operation; nothing recorded (a Runtime crash) stays unknown.
    const error =
      c.error && c.source === 'native-stopped'
        ? { ...c.error, stop: turn.summary.error?.stop ?? { by: 'unknown' as const } }
        : c.error;
    const outcome = {
      kind: 'outcome' as const,
      outcome: c.outcome,
      ...(error ? { error } : {}),
      ...(c.limitId !== undefined ? { limitId: c.limitId } : {}),
    };
    validateDriverFact(outcome);
    let seq = Number(
      db.get('SELECT MAX(seq) AS seq FROM facts WHERE invocation=?', c.invocationId)?.seq ?? 0,
    );
    const base = {
      op: 'fact' as const,
      sessionId: c.sessionId,
      turnId: c.turnId,
      invocationId: c.invocationId,
    };
    // A native stop says why in its outcome (`PROCESS_STOPPED`, explained by the client); a notice
    // repeating it would say the same thing twice.
    if (c.recovered && c.source !== 'native-stopped') {
      db.applyFact({
        ...base,
        driverSeq: ++seq,
        fact: {
          kind: 'text',
          key: 'runtime-recovery',
          channel: 'commentary',
          notice: c.source === 'not-dispatched' ? 'info' : 'warning',
          text:
            c.source === 'not-dispatched'
              ? 'Runtime recovered an operation that never reached provider launch.'
              : 'Runtime recovered a verified execution outcome. Output not persisted before interruption is unavailable.',
        },
      });
    }

    db.applyFact({ ...base, driverSeq: seq + 1, fact: outcome }, true);
    const settled = db.turn(c.turnId, c.sessionId).summary;
    if (settled.state !== 'terminal') {
      fail('SESSION_RECOVERY_REQUIRED', 'Verified outcome was not committed.');
    }

    if (c.source === 'not-dispatched') {
      db.run(
        `UPDATE turns SET data=json_set(data,'$.neverDispatched',json('true')) WHERE id=? AND session=?`,
        c.turnId,
        c.sessionId,
      );
    }

    const result = { turnId: c.turnId, outcome: settled.outcome, reconciled: true };
    db.remember(c.actor, 'reconcile', scope, c.requestId, input, result);

    return result;
  }

  return { candidates, reconcile };
}
