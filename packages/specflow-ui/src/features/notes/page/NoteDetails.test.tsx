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
  declinedNote,
  fallbackNote,
  givenBackDecisionNote,
  ownerDecisionNote,
  reopenedDecisionNote,
  replacedDecisionNote,
  openNote,
  outboxNote,
  outsideNote,
  plannedNote,
  postponedNote,
  retryHeaderNote,
  withAttention,
  workingNote,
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

  it('says where the note was found: the Task, step and attempt', () => {
    expect(details(outboxNote)).toContain(
      'Token exchange endpoint and session cookie · Implementation · attempt 1',
    );
    // A closed note about that same Task names it once.
    const own = details(cookieNote);
    expect(own).toContain('Review · attempt 1');
    expect(own).not.toContain('session cookie · Review');
    // An ad-hoc conversation.
    expect(details(retryHeaderNote)).toContain('Agent conversation');
  });

  it('says why a decision request came back from a cancelled Task, as for an ordinary note', () => {
    const shown = details(withAttention(reopenedDecisionNote));
    expect(shown).toContain('Its Task was cancelled');
    expect(shown).toContain('It was planned in this Task, so nothing handles it now.');
    expect(shown).toContain('href="/specs/sso/tasks/T-05');
    expect(details(withAttention(awaitingDecisionNote))).not.toContain('Its Task was cancelled');
  });

  it('says why a note came back from a finished Task, with a link to it', () => {
    const shown = details(withAttention(fallbackNote));
    expect(shown).toContain('Came back');
    expect(shown).toContain('Its Task ended without saying what happened to it');
    expect(shown).toContain('/specs/sso/tasks/T-01');
    expect(shown).toContain('>Give to Task<');
  });

  it('says that a Task did not do the note, and the reason its agent gave', () => {
    const shown = details(withAttention(declinedNote));
    expect(shown).toContain('Its Task did not do it');
    expect(shown).toContain('/specs/sso/tasks/T-02');
    expect(shown).toContain('which this Task must not change');
    expect(shown).toContain('>Give to Task<');
  });

  it('never says a note in the work of its Task is done or will be', () => {
    const shown = details(workingNote);
    expect(shown).toContain('>In work<');
    expect(shown).toContain('Given to a Task');
    expect(shown).toContain('in its work · in progress');
    expect(shown).toContain('The note is not done yet.');
  });

  it('names every Task a planned note is given to and how far each is', () => {
    const shown = details(plannedNote);
    expect(shown).toContain('Given to 2 Tasks');
    expect(shown).toContain('/specs/sso/tasks/T-02');
    expect(shown).toContain('/specs/sso/tasks/T-05');
    expect(shown).toContain('its part is done');
    expect(shown).toContain('not started on · on hold');
    expect(shown).toContain('Planned in Token exchange endpoint and session cookie and Audit log');
    expect(shown).toContain('>Change plan<');
    expect(shown).not.toContain('>Give to Task<');
  });

  it('says how a note was postponed, and brings it back', () => {
    for (const [note, help] of [
      [postponedNote, 'It comes back when no Task has work left'],
      [outsideNote, 'This Specification can be completed without it'],
    ] as const) {
      const shown = details(note);
      expect(shown).toContain(help);
      expect(shown).toContain('>Bring back<');
      // The reason is said once: in its section, not again in History.
      expect(shown.match(new RegExp(note.state.postponed!.reason!, 'g'))).toHaveLength(1);
    }
  });

  describe('a decision request (#328 S2)', () => {
    it('says that an agent gave the decision back and why, beside the question and the earlier decision', () => {
      const shown = details(givenBackDecisionNote, listed, { decisions: toReview });
      const once = (text: string) => expect(shown.split(text)).toHaveLength(2);

      once('An agent gave the decision back to you');
      once('An allowlist of issuers does not help');
      once('Keep SAML with unsigned assertions for two tenants');
      once('Keep SAML for both tenants with an allowlist');
      once('Decision given back');
      expect(shown).toContain('Given back by an agent');
      expect(shown).toContain('Awaiting decision');
      expect(shown).toContain('>Decide<');
      expect(shown).not.toContain('Replaced by a later decision');
    });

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

    it('leads with Give to Task on a note to review, the rest in More actions', () => {
      const shown = details(withAttention(openNote));
      expect(shown).toContain('>Give to Task<');
      expect(shown).toContain('aria-label="More actions"');
    });
  });
});
