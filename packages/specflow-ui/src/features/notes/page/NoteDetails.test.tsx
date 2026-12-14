import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { createSpecFlowRouter } from '../../../app/router';
import { appI18n } from '../../../i18n';
import { NoteDetails } from './NoteDetails';
import {
  cookieNote,
  fallbackNote,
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

function Details({ entry, names }: { entry: AgentNoteEntry; names: NoteNames }) {
  const text = useNoteText(names);

  return <NoteDetails entry={entry} text={text} specId="sso" onAction={() => undefined} />;
}

function details(entry: AgentNoteEntry, names: NoteNames = listed) {
  const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: ['/'] }));

  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <Details entry={entry} names={names} />
    </RouterContextProvider>,
  );
}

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
});
