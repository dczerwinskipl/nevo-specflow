import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import type { CheckoutBusy } from '../decisions/decisionRequests';
import { createSpecFlowRouter } from '../../../app/router';
import { appI18n } from '../../../i18n';
import { NoteDetails } from './NoteDetails';
import {
  awaitingDecisionNote,
  cookieNote,
  decidedDecisionNote,
  fallbackNote,
  ownerDecisionNote,
  replacedDecisionNote,
  outboxNote,
  retryHeaderNote,
} from './noteEntries.stories-support';
import { useNoteText, type NoteNames } from './useNoteText';

const taskTitles = new Map([
  ['T-02', 'Token exchange endpoint and session cookie'],
  ['T-05', 'Audit log of sign-in events'],
]);
const listed: NoteNames = {
  taskTitles,
  sessionTitles: new Map([
    ['session-impl', 'Implement token exchange'],
    ['session-review', 'Review security scenarios'],
  ]),
};

interface DecisionProps {
  readonly decisions?: DecisionFacts;
  readonly busy?: CheckoutBusy;
}

function Details({
  entry,
  names,
  ...decision
}: { entry: AgentNoteEntry; names: NoteNames } & DecisionProps) {
  const text = useNoteText(names);

  return (
    <NoteDetails
      entry={entry}
      text={text}
      specId="sso"
      onAction={() => undefined}
      onDecisionAction={() => undefined}
      {...decision}
    />
  );
}

function details(entry: AgentNoteEntry, names: NoteNames = listed, decision: DecisionProps = {}) {
  const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: ['/'] }));

  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <Details entry={entry} names={names} {...decision} />
    </RouterContextProvider>,
  );
}

const toReview: DecisionFacts = {
  returns: [
    { step: 'solution', title: 'Solution' },
    { step: 'design', title: 'Design' },
  ],
  executor: { kind: 'step', step: 'review', title: 'Review' },
};

describe('NoteDetails', () => {
  beforeEach(async () => {
    await appI18n.changeLanguage('en');
  });

  it('shows History only once the note has a stored change', () => {
    expect(details(outboxNote)).not.toContain('>History<');
    expect(details(cookieNote)).toContain('>History<');
  });

  it('links the source Session only while the Specification lists it', () => {
    const shown = details(outboxNote);
    expect(shown).toContain('href="/sessions/session-impl');
    expect(shown).toContain('>Implement token exchange<');

    const unlisted = details(outboxNote, { taskTitles, sessionTitles: new Map() });
    expect(unlisted).not.toContain('/sessions/');
    expect(unlisted).toContain('Implementation · attempt 1');
  });

  it("names the attempt's Task only when it is not the note's own target", () => {
    // Recorded under T-02, about T-05: the Task is named.
    expect(details(outboxNote)).toContain(
      'Token exchange endpoint and session cookie · Implementation · attempt 1',
    );
    // Recorded under T-02 and moved to T-02: only the step and attempt.
    const own = details(cookieNote);
    expect(own).toContain('Review · attempt 1');
    expect(own).not.toContain('session cookie · Review');
    // An ad-hoc conversation.
    expect(details(retryHeaderNote)).toContain('Agent conversation');
  });

  it('says an open note about a finished Task is about the whole Specification now, and why', () => {
    const shown = details(fallbackNote);
    expect(shown).toContain('About the whole specification now');
    expect(shown).toContain(
      'It was recorded about task “Evaluate identity provider SDKs”, which has finished, so no agent of that task will handle it.',
    );
    expect(shown).toContain('change its target to a task that will handle it');
    expect(shown).not.toContain('Needs handling again');
  });

  describe('a decision request (#328 S2)', () => {
    it('leads with Decide while it waits, says what is to be decided and never changes target', () => {
      const shown = details(awaitingDecisionNote, listed, { decisions: toReview });

      expect(shown).toContain('Awaiting decision');
      expect(shown).toContain('Requires a decision before the specification can complete.');
      expect(shown).toContain('>Decision request<');
      expect(shown).toContain('>Decide<');
      expect(shown).toContain('Keep SAML with unsigned assertions');
      expect(shown).toContain('Return to Solution');
      expect(shown).toContain('Decision requested');
      expect(shown).not.toContain('Change target');
      expect(shown).not.toContain('Requires decision');
    });

    it('names who executes a decision, distinguishes brief delivery, and offers session carry-out when no step will', () => {
      const decided = details(decidedDecisionNote, listed, { decisions: toReview });
      expect(decided).toContain('Awaiting execution');
      expect(decided).toContain(
        'Delivered to the agent of Review in its next brief (not carried out yet).',
      );
      expect(decided).toContain(
        'Specification completion until the decision is carried out and the note is closed.',
      );
      expect(decided).toContain('More actions');

      const none = details(decidedDecisionNote, listed, {
        decisions: {
          returns: [],
          executor: { kind: 'none', until: { step: 'accept', title: 'Acceptance' } },
        },
      });
      expect(none).toContain('Agent session required — no step runs before Acceptance.');
      expect(none).toContain('Carry out in a session');
    });

    it('keeps a replaced decision in History, marked, and the decided return as a fact', () => {
      const shown = details(replacedDecisionNote, listed, { decisions: toReview });

      expect(shown).toContain('Replaced by a later decision');
      expect(shown).toContain('Decided: return to Design');
      expect(shown).toContain('Returned to Design');
    });

    it('reads a request created with its note as one History entry, the owner’s or an agent’s', () => {
      for (const created of [ownerDecisionNote, awaitingDecisionNote]) {
        const shown = details(created);

        expect(shown).toContain('Decision requested');
        expect(shown).not.toContain('Asked for your decision');
        // "Recorded" only as the context's term, never as a second History entry.
        expect(shown.match(/>Recorded</g)).toHaveLength(1);
      }

      // The agent's entry keeps its source and its recommendation.
      const agent = details(awaitingDecisionNote);
      expect(agent).toContain('Recommended: return to Solution');
    });

    it('keeps a later escalation of an ordinary note as its own History entry', () => {
      const { raisedWith: _raisedWith, ...decision } = awaitingDecisionNote.state.decision!;
      const shown = details({
        ...awaitingDecisionNote,
        state: { ...awaitingDecisionNote.state, decision },
      });

      expect(shown).toContain('Asked for your decision');
      expect(shown).not.toContain('Decision requested');
    });

    it('says an agent turn holds the checkout, links its Session and disables every action', () => {
      const shown = details(awaitingDecisionNote, listed, {
        decisions: toReview,
        busy: { sessionId: 'session-impl', work: 'Implement' },
      });

      expect(shown).toContain(
        'an agent turn is running in this specification’s checkout (Implement)',
      );
      expect(shown).toContain('href="/sessions/session-impl');
      expect(shown.match(/<button[^>]*disabled=""/g)?.length).toBe(2);
    });

    it('offers direct Decide and More actions on an open ordinary note', () => {
      const shown = details(outboxNote);
      expect(shown).toContain('>Resolve<');
      expect(shown).toContain('>Decide<');
      expect(shown).toContain('aria-label="More actions"');
    });
  });
});
