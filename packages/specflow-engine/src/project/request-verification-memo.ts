import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request-scoped verification.
 *
 * A read request (overview, workspace, documents, create-options, ...) calls
 * registry reads and workspace inspections many times. Reads MUST NOT spawn Git:
 * inside `runReadRequest` workspace/Project Home verification switches to the
 * filesystem-only trust model (see "Verification trust model" in
 * docs/architecture/runtime/project-home-and-workspaces.md):
 * Project Home identity is the one verified at Engine open, and every read only
 * re-checks cheap on-disk evidence (marker, Git instance sentinel, `.git` link
 * of the checkout, linked identity marker, realpath containment).
 *
 * A workflow mutation (`runVerifiedMutation`: one step start, finish, Task change, ...)
 * keeps the full Git-backed verification but runs it once per operation: the
 * control-lock admission resolves the Project Home with Git afresh (and refreshes
 * the memo), and every later membership check of the same operation reuses what it
 * proved instead of resolving the Project Home again for each Specification lookup.
 * The operation changes neither the registry nor any checkout's Git identity.
 *
 * The scope memoises each verification once, including in-flight (coalesced) work.
 * It lives in an AsyncLocalStorage scope owned by exactly one request, so concurrent
 * requests never share results and nothing outlives the request. Create proves the
 * repository once per journal step (its checks share one scope, its effects and transitions
 * stay outside) and once per Specification lookup; close/integrate, archive and registry
 * writes run the full Git-backed verification at every step; `runGitFreeMutation`
 * (existing-workspace create with Git disabled) uses the read checks without a memo. Engines keep their own
 * `readRegistry`, so wrapped/instrumented engines behave unchanged.
 */
interface VerificationScope {
  /** Per-request memo; absent for a Git-free mutation (no cached verification may outlive a step). */
  readonly memo?: Map<string, Promise<unknown>>;
  /** A workflow mutation: verification uses Git (once per operation), not the disk-only checks. */
  readonly gitBacked?: true;
  /** Durable multi-step Create: reuses unchanged physical HomeProof, but re-checks mutable ignore rules at each admission. */
  readonly verifySecurityOnAdmission?: true;
  /** Evidence a workflow mutation proved with Git, by kind (the control-lock home proof). */
  readonly proven?: Map<string, unknown>;
  /**
   * The workflow mutation's work settled. A continuation that outlives it (a timer or a stream
   * handler it started) still sees this scope, but remembers nothing and verifies in full.
   */
  ended?: true;
}
const scope = new AsyncLocalStorage<VerificationScope | undefined>();

/** Prefix of the memo keys that hold Project Home answers (`home.ts`), as opposed to a checkout's. */
export const HOME_VERIFICATION_KEY = 'home:';

export function runReadRequest<T>(work: () => Promise<T>): Promise<T> {
  const current = scope.getStore();
  // A read inside a read keeps its scope; a read inside a workflow mutation still reads without Git.
  if (current && current.gitBacked === undefined) {
    return work();
  }

  return scope.run({ memo: new Map() }, work);
}

/** Runs work that belongs to no request, although one started it: it verifies by itself, in full. */
export function outsideOfRequest<T>(work: () => T): T {
  return scope.run(undefined, work);
}

/**
 * A mutation that is not Git-related (create into an EXISTING workspace of a project
 * with Git disabled) uses the same filesystem-only verification as reads but is NOT
 * memoised: each admission step re-checks the disk.
 */
export function runGitFreeMutation<T>(work: () => Promise<T>): Promise<T> {
  const current = scope.getStore();
  if (current && current.ended === undefined) {
    return work();
  }

  return scope.run({}, work);
}

/**
 * A workflow mutation: full Git-backed verification, once per operation (see above). Inside an
 * existing scope (a read, or the same mutation) the work keeps that scope.
 */
export function runVerifiedMutation<T>(work: () => Promise<T>): Promise<T> {
  const current = scope.getStore();
  if (current && current.ended === undefined) {
    return work();
  }

  return runFreshVerification(work);
}

/**
 * Durable multi-step Create scope: reuses physical HomeProof when unchanged on disk, while
 * requiring mutable security checks (e.g. `check-ignore` covering global excludes & index)
 * to re-run at each control-lock admission.
 */
export function runVerifiedCreate<T>(work: () => Promise<T>): Promise<T> {
  const current = scope.getStore();
  if (current && current.ended === undefined && current.verifySecurityOnAdmission) {
    return work();
  }

  const operation: VerificationScope = {
    memo: new Map(),
    gitBacked: true,
    verifySecurityOnAdmission: true,
    proven: new Map(),
  };

  return scope.run(operation, async () => {
    try {
      return await work();
    } finally {
      operation.ended = true;
      operation.memo?.clear();
      operation.proven?.clear();
    }
  });
}

/** True when a scope reuses HomeProof only for identity and must re-verify mutable ignore rules at admission. */
export function mustVerifySecurityOnAdmission(): boolean {
  const current = scope.getStore();

  return (
    current !== undefined &&
    current.ended === undefined &&
    current.verifySecurityOnAdmission === true
  );
}

/**
 * Full Git-backed verification in a scope of its own, also inside a running read or mutation: `work`
 * sees nothing they remembered, and they see nothing it proved. Used by the Engine open.
 */
export function runFreshVerification<T>(work: () => Promise<T>): Promise<T> {
  const operation: VerificationScope = { memo: new Map(), gitBacked: true, proven: new Map() };

  return scope.run(operation, async () => {
    try {
      return await work();
    } finally {
      operation.ended = true;
      operation.memo?.clear();
      operation.proven?.clear();
    }
  });
}

/** True while verification must not use Git (read request or Git-free mutation). */
export function isReadRequest(): boolean {
  const current = scope.getStore();

  return current !== undefined && current.gitBacked === undefined;
}

/**
 * Remember `compute` for the rest of the request. With `refresh` it is computed again and replaces
 * what was remembered (an admission that must re-prove the Project Home with Git).
 */
export function memoizeVerification<T>(
  key: string,
  compute: () => Promise<T>,
  options: { readonly refresh?: boolean } = {},
): Promise<T> {
  const current = scope.getStore();
  const memo = current?.ended ? undefined : current?.memo;
  if (!memo) {
    return compute();
  }

  const existing = memo.get(key);
  if (existing && options.refresh !== true) {
    return existing as Promise<T>;
  }

  const pending = compute();
  memo.set(key, pending);

  return pending;
}

/**
 * Record `value` as what `key` verifies for the rest of the current verified operation, without
 * running its check: the caller proved it another way (evidence pinned when the check ran with Git).
 * No-op outside a running verified operation.
 */
export function seedVerification<T>(key: string, value: T): void {
  const current = scope.getStore();
  if (current?.gitBacked && current.ended === undefined) {
    current.memo?.set(key, Promise.resolve(value));
  }
}

/**
 * What the current workflow mutation last proved with Git under `key` (`undefined` outside one).
 * The caller decides whether that proof still applies (it compares fresh on-disk evidence with it).
 */
export function provenInOperation<T>(key: string): T | undefined {
  const current = scope.getStore();

  return current?.ended ? undefined : (current?.proven?.get(key) as T | undefined);
}

/** Record evidence just proved with Git for the rest of the workflow mutation (no-op outside one). */
export function rememberProvenInOperation(key: string, value: unknown): void {
  const current = scope.getStore();
  if (current?.ended === undefined) {
    current?.proven?.set(key, value);
  }
}

/**
 * Forget what the current workflow mutation verified, at a later control-lock admission. With
 * `keepHome` the Project Home answers stay (its pinned physical evidence is unchanged) and only the
 * checkout verifications go: a checkout can change between lock sections without changing that
 * evidence (its identity marker, its ignore rules). Without it everything goes, proofs included.
 */
export function forgetOperationVerification(options: { readonly keepHome: boolean }): void {
  const current = scope.getStore();
  if (current?.gitBacked === undefined) {
    return;
  }

  for (const key of [...(current.memo?.keys() ?? [])]) {
    if (!options.keepHome || !key.startsWith(HOME_VERIFICATION_KEY)) {
      current.memo?.delete(key);
    }
  }

  if (!options.keepHome) {
    current.proven?.clear();
  }
}
