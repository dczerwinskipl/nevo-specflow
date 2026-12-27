import type { StatusTone } from '../../design-system/statusTone';
import type { IconName } from '../foundations/Icon';

/** One glyph and one colour per tone for every message (`Alert`, `InlineNote`). */
export const toneIcons = {
  neutral: null,
  info: 'info',
  success: 'circle-check',
  attention: 'triangle-alert',
  danger: 'circle-alert',
} as const satisfies Record<StatusTone, IconName | null>;

export const toneIconClasses = {
  neutral: 'text-content-muted',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-status-danger',
} as const satisfies Record<StatusTone, string>;
