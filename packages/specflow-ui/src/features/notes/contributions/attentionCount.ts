import type { TFunction } from 'i18next';

/**
 * The count beside a preview's heading: how many notes need the owner and how many there are; one
 * number when they are the same.
 */
export const attentionCount = (t: TFunction, needed: number, total: number): string =>
  needed === total
    ? t('agentNotes.preview.needed', { count: needed })
    : t('agentNotes.preview.counts', { count: needed, total });
