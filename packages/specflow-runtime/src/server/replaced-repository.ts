import { ProjectHomeError } from '@nevo/specflow-engine';

/**
 * The project's Git repository is another one than SpecFlow knows (`PROJECT_HOME_MISMATCH`). It stops
 * every read and write alike, so no feature answers it as its own unavailable source: the code and the
 * message, which says what to do, reach the client. A feature without a place for them lets the error
 * through to the Runtime error handler.
 */
export function isReplacedRepository(error: unknown): error is ProjectHomeError {
  return error instanceof ProjectHomeError && error.code === 'PROJECT_HOME_MISMATCH';
}
