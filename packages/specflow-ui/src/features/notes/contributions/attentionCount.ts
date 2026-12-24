import type { TFunction } from 'i18next';

/**
 * The count beside a preview's heading: how many notes need the owner of how many there are; one
 * number when they are the same, and only how many there are when none needs the owner.
 */
export const attentionCount = (t: TFunction, needed: number, total: number): string =>
  needed === 0
    ? String(total)
    : needed === total
      ? t('agentNotes.preview.needed', { count: needed })
      : t('agentNotes.preview.counts', { count: needed, total });
