/**
 * The `latency` of a `ProjectRepositoryStory` in a test's hands: answers wait from `hold` until
 * `release`, so what the page shows meanwhile is there to look at.
 */
export function heldAnswers() {
  let answer = Promise.withResolvers<void>();
  answer.resolve();

  return {
    latency: () => answer.promise,
    hold: () => {
      answer = Promise.withResolvers<void>();
    },
    release: () => answer.resolve(),
  };
}
