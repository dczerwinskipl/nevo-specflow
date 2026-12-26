import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';
import type { CheckoutBusy } from '../decisions/decisionRequests';
import { createSpecFlowRouter } from '../../../app/router';
import { appI18n } from '../../../i18n';
import { NoteDetails } from './NoteDetails';
import {
  awaitingDecisionNote,
  carriedBy,
  cookieNote,
  decidedDecisionNote,
  declinedNote,
  fallbackNote,
  givenBackDecisionNote,
  ownerDecisionNote,
  recommending,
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
  readonly busy?: CheckoutBusy;
  readonly starting?: boolean;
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

const carried = (carrier: DecisionCarrier, props: DecisionProps = {}) =>
  details(withAttention(carriedBy(decidedDecisionNote, carrier)), listed, props);
const session = (state: 'working' | 'asks'): DecisionCarrier => ({
  kind: 'session',
  state,
  startedBy: 'automation',
  sessionId: 'session-9',
  provider: 'codex',
  startedAt: '2026-12-11T10:05:00.000Z',
});
const primaryButtons = (html: string) =>
  [...html.matchAll(/<button[^>]*>(?:(?!<\/button>).)*<\/button>/g)]
    .map(([button]) => button)
    .filter((button) => button.includes('bg-action-primary'));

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
      const shown = details(givenBackDecisionNote);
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
      const shown = details(awaitingDecisionNote);

      expect(shown).toContain('Awaiting decision');
      expect(shown).toContain('>Decision request<');
      expect(shown).toContain('>Decide<');
      expect(shown).toContain('Keep SAML with unsigned assertions');
      expect(shown).toContain('Return to Solution');
      expect(shown).toContain('Decision requested');
      expect(shown).not.toContain('Change target');
      expect(shown).not.toContain('Requires decision');
    });

    it.each([
      [{ kind: 'automation' }, 'An agent carries out the decision before the next task.'],
      [
        { kind: 'step', step: 'review', title: 'Review' },
        'An agent carries out the decision in Review.',
      ],
    ] as const)('says who carries the decision out, and asks the owner nothing: %o', (by, text) => {
      const shown = carried(by);

      expect(shown).toContain(text);
      expect(shown).toContain('Awaiting execution');
      expect(shown).toContain('aria-label="More actions"');
      expect(shown).not.toContain('Run with agent');
      expect(primaryButtons(shown)).toEqual([]);
    });

    it.each([
      ['working', 'In progress'],
      ['asks', 'Waiting for you'],
    ] as const)('opens the Session of the agent that %s, with its badge', (state, badge) => {
      const shown = carried(session(state));

      expect(shown).toContain(badge);
      expect(shown).not.toContain('Awaiting execution');
      expect(shown).toContain('>Open session<');
      // Only a question is the owner's to answer.
      expect(primaryButtons(shown)).toHaveLength(state === 'asks' ? 1 : 0);
    });

    it('offers to run an agent when nobody carries the decision out by itself', () => {
      const shown = carried({ kind: 'owner', reason: 'automation-off' });
      expect(primaryButtons(shown).join('')).toMatch(/Run with agent(?!…)/);
      // The agent choice opens first.
      expect(carried({ kind: 'owner', reason: 'no-agent' })).toContain('Run with agent…');
      expect(shown).not.toContain('data-decision-carrier');

      expect(carried({ kind: 'owner', reason: 'not-carried-out' })).toContain(
        'data-decision-carrier',
      );
      const starting = carried({ kind: 'owner', reason: 'automation-off' }, { starting: true });
      expect(starting).toContain('aria-busy="true"');
      expect(primaryButtons(starting)).toEqual([]);
    });

    it('starts no agent while another one works, and names it once', () => {
      const shown = carried(
        { kind: 'owner', reason: 'automation-off' },
        { busy: { sessionId: 'session-impl', work: 'Implement' } },
      );

      expect(shown).toContain('You can run an agent when the current one finishes.');
      expect(shown).not.toContain('Run with agent');
      expect(primaryButtons(shown)).toEqual([]);
      expect(shown).not.toContain('an agent turn is running');
    });

    it.each([
      ['awaiting-confirmation', 'Decided · after you confirm the result of Design'],
      ['person-working', 'Decided · after Design is finished'],
    ] as const)('offers no start the Runtime refuses: %s', (reason, text) => {
      const shown = carried({ kind: 'owner', reason, step: 'design', title: 'Design' });

      expect(shown).toContain(text);
      expect(shown).not.toContain('Run with agent');
      expect(primaryButtons(shown)).toEqual([]);
    });

    it('leads with Change decision when no agent can carry it out', () => {
      const shown = carried({ kind: 'owner', reason: 'no-step' });

      expect(shown).toContain('Decided · no agent can carry it out');
      expect(primaryButtons(shown).join('')).toContain('Change decision');
      expect(shown).not.toContain('Run with agent');
    });

    it('says in its own words that the decision was left to the agent', () => {
      const { decision } = decidedDecisionNote.state;
      const shown = details({
        ...decidedDecisionNote,
        state: {
          ...decidedDecisionNote.state,
          decision: { ...decision, current: { ...decision!.current!, answer: 'delegated' } },
        },
      });

      expect(shown).toContain('The agent decides.');
    });

    it('shows what the agent recommends beside the question', () => {
      const shown = details(
        recommending(awaitingDecisionNote, { text: 'Drop SAML.', reason: 'Simpler.' }),
      );

      expect(shown).toContain('Drop SAML.');
      expect(shown).toContain('Simpler.');
    });

    it('keeps a replaced decision in History, marked, and the decided return as a fact', () => {
      const shown = details(replacedDecisionNote);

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

    it('can be decided while an agent works where the Runtime allows it', () => {
      const allowed = (entry: AgentNoteEntry): AgentNoteEntry => ({
        ...entry,
        state: { ...entry.state, decision: { ...entry.state.decision, whileAgentWorks: true } },
      });
      const busy = { sessionId: 'session-impl', work: 'Implement' };
      const asked = details(allowed(awaitingDecisionNote), listed, { busy });
      expect(primaryButtons(asked).join('')).toContain('Decide');
      expect(asked).not.toContain('an agent turn is running');

      const left = carriedBy(decidedDecisionNote, { kind: 'owner', reason: 'no-step' });
      expect(primaryButtons(details(left, listed, { busy }))).toEqual([]);
      expect(primaryButtons(details(allowed(left), listed, { busy })).join('')).toContain(
        'Change decision',
      );
    });

    it('says an agent turn holds the checkout, links its Session and disables every action', () => {
      const shown = details(awaitingDecisionNote, listed, {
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
