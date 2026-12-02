/**
 * Where the Session lifecycle reports a failure it contains (the Runtime's Fastify logger in
 * production): a Turn left unknown, a settlement that could not run. Nothing here reaches a client.
 */
export interface SessionLog {
  warn(details: Record<string, unknown>, message: string): void;
}

/** The details of a contained failure: the error, and the underlying one it was mapped from. */
export function failureDetails(error: unknown): Record<string, unknown> {
  const cause = error instanceof Error ? error.cause : undefined;

  return { err: error, ...(cause !== undefined ? { cause } : {}) };
}
