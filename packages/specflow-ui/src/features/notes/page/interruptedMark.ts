import type { TFunction } from 'i18next';
import type { InterruptedResolution } from '../read-model';

/** The short sha the notes show for a commit. */
const short = (sha: string) => sha.slice(0, 7);

/**
 * The status of a note an interrupted attempt decided (c1-design §6a), on its row and its details'
 * badge: never the status word alone; work not secured is never shown as done.
 */
export function interruptedStatus(
  t: TFunction,
  status: string,
  mark: InterruptedResolution,
): string {
  return mark.work === 'pending' || mark.work === 'failed'
    ? t('agentNotes.interrupted.rowUnsecured')
    : t('agentNotes.interrupted.rowUnverified', { status });
}

/** The details' sentence saying what backs the resolution of an interrupted attempt. */
export function interruptedSentence(t: TFunction, mark: InterruptedResolution): string {
  switch (mark.work) {
    case 'committed':
    case 'owner':
      return mark.sha
        ? t(`agentNotes.interrupted.${mark.work}`, { sha: short(mark.sha) })
        : t(`agentNotes.interrupted.${mark.work}NoSha`);
    case 'none':
    case 'pending':
    case 'failed':
      return t(`agentNotes.interrupted.${mark.work}`);
  }
}
