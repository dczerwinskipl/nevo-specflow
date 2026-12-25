import { HIDDEN_SETTING_VALUE } from '@nevo/specflow-contracts/settings';

/**
 * Whether the Runtime hid a value, or a part of it, because it may hold a secret (an address with
 * credentials). Such a value is said to be hidden and never shown as the address it no longer is.
 */
export const isHidden = (value: unknown): boolean =>
  typeof value === 'string' && value.includes(HIDDEN_SETTING_VALUE);
