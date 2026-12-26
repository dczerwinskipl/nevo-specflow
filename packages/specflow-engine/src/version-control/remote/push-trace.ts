import { readFile } from 'node:fs/promises';

/** What happened to the user's `pre-push` hook during a push. */
export type PrePushHook = 'none' | 'running' | 'passed' | 'failed';

interface TraceEvent {
  readonly event?: string;
  readonly sid?: string;
  readonly child_id?: number;
  readonly child_class?: string;
  readonly hook_name?: string;
  readonly code?: number;
}

/**
 * Reads the event trace Git wrote of a push (`GIT_TRACE2_EVENT`). Git's output does not say whether
 * a hook stopped it: a failed hook and a broken connection both end with "failed to push some refs".
 */
export async function prePushHookOf(path: string): Promise<PrePushHook> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return 'none';
  }

  return hookOfTrace(text);
}

export function hookOfTrace(text: string): PrePushHook {
  const events = text.split('\n').flatMap((line): TraceEvent[] => {
    try {
      return [JSON.parse(line) as TraceEvent];
    } catch {
      // The last line of a Git that was stopped may be cut.
      return [];
    }
  });
  // Git commands the hook runs write to the same file, under their own session ids.
  const own = events.filter((entry) => entry.sid === events[0]?.sid);
  const hook = own.find(
    (entry) =>
      entry.event === 'child_start' &&
      entry.child_class === 'hook' &&
      entry.hook_name === 'pre-push',
  );
  if (hook === undefined) {
    return 'none';
  }

  const exit = own.find(
    (entry) => entry.event === 'child_exit' && entry.child_id === hook.child_id,
  );

  return exit === undefined ? 'running' : exit.code === 0 ? 'passed' : 'failed';
}
