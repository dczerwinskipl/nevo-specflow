import { createContext, useContext } from 'react';

/** What the conversation lets something inside an answer do with the place around it. */
export interface ConversationPlace {
  readonly scroller: HTMLElement | null;
  /** Changes a height on the person's press; `still` stays where it is (`useConversationScroll`). */
  readonly resizeAround: (change: () => void, still: HTMLElement) => void;
  /** Adds to the message being written and takes the person there; absent where none can be written. */
  readonly write?: ((text: string) => void) | undefined;
}

export const ConversationPlaceContext = createContext<ConversationPlace | undefined>(undefined);

export const useConversationPlace = () => useContext(ConversationPlaceContext);
