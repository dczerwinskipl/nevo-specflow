import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { artifactAddress } from '@nevo/specflow-contracts/sessions';
import type { SendOutcome, SentAnswer } from '../../feed';
import type { ShownArtifact } from '../artifactsPanel';

/** `working`: the agent works and takes no message until it ends; `blocked`: a notice above the Composer says why. */
export type AnswerSending = 'ready' | 'working' | 'blocked';

/** What the conversation gives: only it knows whether the Session takes a message now. */
interface Outlet {
  /** Absent where nobody can write, as in an archived Session. */
  readonly sending: AnswerSending | undefined;
  readonly agent: string;
  /** What the Runtime took, by the address of the version. */
  readonly answers: Readonly<Record<string, SentAnswer>>;
  readonly send: (message: string) => Promise<SendOutcome>;
}

function createAnswerSender() {
  let outlet: Outlet | undefined;
  const listeners = new Set<() => void>();

  return {
    connect: (next: Outlet | undefined) => {
      const changed =
        next?.sending !== outlet?.sending ||
        next?.agent !== outlet?.agent ||
        next?.answers !== outlet?.answers;
      outlet = next;
      if (changed) {
        listeners.forEach((listener) => listener());
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => void listeners.delete(listener);
    },
    sending: () => outlet?.sending,
    agent: () => outlet?.agent,
    answers: () => outlet?.answers,
    send: (message: string) => outlet?.send(message) ?? Promise.resolve<SendOutcome>('refused'),
  };
}

type AnswerSender = ReturnType<typeof createAnswerSender>;
const AnswerSenderContext = createContext<AnswerSender | undefined>(undefined);

/**
 * Around the conversation and the full preview, which lies above it: an answer from either is sent by
 * the conversation, with the rules of its Composer.
 */
export function AnswerSenderProvider({ children }: { children: ReactNode }) {
  const [sender] = useState(createAnswerSender);

  return <AnswerSenderContext.Provider value={sender}>{children}</AnswerSenderContext.Provider>;
}

/** The conversation sends the answers while it is there. */
export function useSendsAnswers(outlet: Outlet) {
  const sender = useContext(AnswerSenderContext);
  useLayoutEffect(() => {
    sender?.connect(outlet);
  });
  useLayoutEffect(() => () => sender?.connect(undefined), [sender]);
}

const never = () => () => undefined;
const nothing = () => undefined;

export function useAnswerSender({ artifactId, version }: ShownArtifact) {
  const sender = useContext(AnswerSenderContext);
  const subscribe = sender?.subscribe ?? never;
  const answers = useSyncExternalStore(subscribe, sender?.answers ?? nothing);

  return {
    sending: useSyncExternalStore(subscribe, sender?.sending ?? nothing),
    agent: useSyncExternalStore(subscribe, sender?.agent ?? nothing),
    /** The last answer to this version, wherever it was given. */
    sent: answers?.[artifactAddress(artifactId, version)],
    send: sender?.send,
  };
}
