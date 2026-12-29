import { AsyncLocalStorage } from 'node:async_hooks';

interface Answers<T> {
  readonly kept: Map<string, Promise<T>>;
  /** The read settled: what it started and left running asks Git itself. */
  ended?: true;
}

const scope = new AsyncLocalStorage<Answers<unknown> | undefined>();

/**
 * Runs one read in which Git is asked each question once: the same command in the same checkout
 * answers from the first time, also while that one still runs. For a read that is put together from
 * several, each of which asks for HEAD, the refs and the configuration. Nothing outlives the read, and
 * after a change by the read itself, or a wait for the Git host, everything is asked anew
 * ({@link forgetGitAnswers}). Never for an operation, which has to see what changed since it started.
 */
export function askGitOnce<T>(work: () => Promise<T>): Promise<T> {
  const current = scope.getStore();
  if (current && current.ended === undefined) {
    return work();
  }

  const answers: Answers<unknown> = { kept: new Map() };

  return scope.run(answers, async () => {
    try {
      return await work();
    } finally {
      answers.ended = true;
      answers.kept.clear();
    }
  });
}

/** Whether this runs in a read ({@link askGitOnce}), so nothing is changed by what it answers. */
export function isGitRead(): boolean {
  const answers = scope.getStore();

  return answers !== undefined && answers.ended === undefined;
}

/** Runs work that goes on without the read that started it: it asks Git itself. */
export function outsideOfRead<T>(work: () => T): T {
  return scope.run(undefined, work);
}

/**
 * What Git answered this read so far may be old: a command changed the repository, or the read waited
 * for something else than Git and somebody may have switched the branch meanwhile.
 */
export function forgetGitAnswers(): void {
  scope.getStore()?.kept.clear();
}

/** The answer to `question` in this read, else what `ask` says. A failed one is asked again. */
export function answerOnce<T>(question: string, ask: () => Promise<T>): Promise<T> {
  const answers = scope.getStore();
  if (answers === undefined || answers.ended) {
    return ask();
  }

  const { kept } = answers;
  const known = kept.get(question);
  if (known !== undefined) {
    return known as Promise<T>;
  }

  const asked = ask();
  kept.set(question, asked);
  asked.catch(() => {
    if (kept.get(question) === asked) {
      kept.delete(question);
    }
  });

  return asked;
}
