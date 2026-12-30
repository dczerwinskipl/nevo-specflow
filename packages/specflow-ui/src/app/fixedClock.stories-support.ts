/**
 * For `beforeEach` of a story that shows times: its clock starts at `at`, so that a snapshot says the
 * same in every build. The clock runs on, as what waits for time to pass would wait for ever.
 */
export function fixedClock(at: string): () => () => void {
  return () => {
    const RealDate = globalThis.Date;
    const ahead = RealDate.parse(at) - RealDate.now();
    const now = () => RealDate.now() + ahead;
    globalThis.Date = new Proxy(RealDate, {
      construct: (target, args: unknown[], newTarget) =>
        Reflect.construct(target, args.length > 0 ? args : [now()], newTarget) as Date,
      get: (target, key) => (key === 'now' ? now : (Reflect.get(target, key) as unknown)),
    });

    return () => {
      globalThis.Date = RealDate;
    };
  };
}
