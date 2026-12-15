import { useState } from 'react';
import type { ProviderModelChoice } from './providerDraft';

/** Form-owned history: selection slots may unmount without losing another provider's draft. */
export function useProviderDrafts<Choice extends ProviderModelChoice>(
  restore: (choice: Choice) => Choice,
  initial: readonly Choice[] = [],
) {
  const [drafts, setDrafts] = useState(initial);

  return {
    drafts,
    select(current: Choice, next: Choice): Choice {
      if (current.providerId === next.providerId) {
        return next;
      }

      // Capture what was displayed, including a derived role/default never explicitly edited.
      setDrafts((previous) => [
        ...previous.filter((choice) => choice.providerId !== current.providerId),
        current,
      ]);
      const remembered = drafts.find((choice) => choice.providerId === next.providerId);

      return remembered ? restore(remembered) : next;
    },
  };
}
