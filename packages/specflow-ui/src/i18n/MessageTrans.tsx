import type { ComponentType, ReactElement } from 'react';
import { Trans } from 'react-i18next';
import type { MessageKey } from './message';

/**
 * `Trans` for a key known only as a `MessageKey` (a rule chose it): its typed props expand the union
 * of every catalogue key, which the compiler cannot represent.
 */
export const MessageTrans = Trans as unknown as ComponentType<{
  i18nKey: MessageKey;
  values: Record<string, string | number>;
  components: Record<string, ReactElement>;
}>;
