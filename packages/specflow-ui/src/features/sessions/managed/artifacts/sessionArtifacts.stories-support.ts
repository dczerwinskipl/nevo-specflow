import {
  artifactReference,
  type ArtifactVersion,
  type ConversationEntry,
  type SessionArtifact,
  type SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../../api';
import { fixtureApi, sessionFixture } from '../managedSession.stories-support';
import type { ManagedSessionsApi } from '../api';
import type { SessionArtifactsApi } from './api';

/**
 * Artifacts of an invented Session that designs how a meeting room is booked: plain grey screens,
 * diagrams and texts, served by a mocked API.
 */

const id = (index: number) => `00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`;

/** `time` today, or that many days ago. */
function at(time: string, daysAgo = 0): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hours, minutes, 0, 0);

  return date.toISOString();
}

/** A neutral screen drawn as an SVG: free hours of a room, and with `summary` the chosen one. */
function bookingScreen(summary: boolean): string {
  const hours = ['8:00', '9:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00'];
  const cells = hours
    .map((hour, index) => {
      const x = 32 + (index % 4) * 146;
      const y = 104 + Math.floor(index / 4) * 60;
      const chosen = index === 2;
      const taken = index === 1 || index === 6;

      return `<rect x="${x}" y="${y}" width="134" height="44" rx="6" fill="${chosen ? '#262626' : '#fff'}" stroke="${taken ? '#e5e5e5' : '#a3a3a3'}"/><text x="${x + 67}" y="${y + 28}" text-anchor="middle" font-size="15" fill="${chosen ? '#fff' : taken ? '#a3a3a3' : '#262626'}">${hour}</text>`;
    })
    .join('');
  const footer = summary
    ? '<rect x="32" y="236" width="572" height="1" fill="#e5e5e5"/><text x="32" y="276" font-size="15" fill="#525252">Sala Brzoza, wtorek, 10:00–11:00</text><rect x="464" y="254" width="140" height="36" rx="6" fill="#262626"/><text x="534" y="277" text-anchor="middle" font-size="15" fill="#fff">Rezerwuj</text>'
    : '<rect x="32" y="236" width="140" height="36" rx="6" fill="#262626"/><text x="102" y="259" text-anchor="middle" font-size="15" fill="#fff">Rezerwuj</text>';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="636" height="308" viewBox="0 0 636 308" font-family="Arial, sans-serif"><rect x=".5" y=".5" width="635" height="307" rx="10" fill="#fff" stroke="#d4d4d4"/><text x="32" y="46" font-size="20" font-weight="700" fill="#171717">Sala Brzoza</text><text x="32" y="74" font-size="15" fill="#525252">Wtorek, 6 osób, ekran i tablica</text>${cells}${footer}</svg>`;
}

/** The same choice on a phone: as tall as the conversation lets an image be. */
function phoneScreen(summary: boolean): string {
  const hours = ['8:00', '9:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00'];
  const rows = hours
    .map((hour, index) => {
      const chosen = summary && index === 2;

      return `<rect x="24" y="${112 + index * 64}" width="342" height="52" rx="6" fill="${chosen ? '#262626' : '#fff'}" stroke="#a3a3a3"/><text x="195" y="${144 + index * 64}" text-anchor="middle" font-size="16" fill="${chosen ? '#fff' : '#262626'}">${hour}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="780" viewBox="0 0 390 780" font-family="Arial, sans-serif"><rect x=".5" y=".5" width="389" height="779" rx="10" fill="#fff" stroke="#d4d4d4"/><text x="24" y="50" font-size="22" font-weight="700" fill="#171717">Sala Brzoza</text><text x="24" y="80" font-size="16" fill="#525252">Wtorek, 6 osób</text>${rows}<rect x="24" y="692" width="342" height="52" rx="6" fill="#262626"/><text x="195" y="724" text-anchor="middle" font-size="16" fill="#fff">${summary ? 'Rezerwuj 10:00' : 'Rezerwuj'}</text></svg>`;
}

const flow = `flowchart LR
  A[Wybór sali] --> B[Wybór godziny]
  B --> C{Sala wolna?}
  C -->|tak| D[Potwierdzenie]
  C -->|nie| B`;

const comparison = `| Wariant | Kliknięcia | Na telefonie |
| --- | --- | --- |
| Siatka godzin | 2 | cztery w rzędzie |
| Lista godzin | 3 | przewijana |
| Oś dnia | 2 | mało czytelna |

**Zalecam siatkę godzin**: od razu widać, kiedy sala jest zajęta.`;

export interface Fixture {
  readonly artifact: Omit<SessionArtifact, 'version' | 'createdAt' | 'bytes'>;
  /** Oldest first. */
  readonly versions: readonly { readonly createdAt: string; readonly content: string }[];
}

const alone = { count: 0 };
const image = { type: 'image', mediaType: 'image/svg+xml' } as const;
const diagram = { type: 'mermaid', mediaType: 'text/vnd.mermaid' } as const;
const text = { type: 'markdown', mediaType: 'text/markdown' } as const;

/** An HTML artifact; `documents` are the addresses of its versions, oldest first. */
export const htmlArtifact = (
  index: number,
  title: string,
  documents: readonly string[],
  otherSessions: SessionArtifact['otherSessions'],
): Fixture => ({
  artifact: { type: 'html', mediaType: 'text/html', artifactId: id(index), title, otherSessions },
  versions: documents.map((content, version) => ({
    createdAt: at(version === documents.length - 1 ? '14:45' : '14:12'),
    content,
  })),
});

/** Newest first. */
export const artifactFixtures = (): readonly Fixture[] => [
  {
    artifact: {
      ...image,
      artifactId: id(1),
      title: 'Ekran rezerwacji sali',
      otherSessions: alone,
    },
    versions: [
      { createdAt: at('14:12'), content: bookingScreen(false) },
      { createdAt: at('14:45'), content: bookingScreen(true) },
    ],
  },
  {
    artifact: { ...diagram, artifactId: id(2), title: 'Przebieg rezerwacji', otherSessions: alone },
    versions: [{ createdAt: at('14:12'), content: flow }],
  },
  {
    artifact: {
      ...text,
      artifactId: id(3),
      title: 'Porównanie wariantów wyboru godziny',
      otherSessions: alone,
    },
    versions: [{ createdAt: at('14:12'), content: comparison }],
  },
  {
    artifact: {
      ...image,
      artifactId: id(4),
      title: 'Plan piętra',
      sourceSession: { sessionId: id(40), title: 'Katalog sal' },
      otherSessions: { count: 1, title: 'Katalog sal' },
    },
    versions: [{ createdAt: at('16:20', 1), content: bookingScreen(false) }],
  },
  {
    artifact: {
      ...diagram,
      artifactId: id(5),
      title: 'Powiadomienia o zmianie rezerwacji',
      otherSessions: alone,
    },
    versions: [{ createdAt: at('16:02', 1), content: flow }],
  },
];

/** The booking screen as it looks on a phone. */
export const phoneScreenFixtures = (): readonly Fixture[] => {
  const [screen, ...others] = artifactFixtures();

  return [
    {
      ...screen!,
      versions: screen!.versions.map((version, index) => ({
        ...version,
        content: phoneScreen(index > 0),
      })),
    },
    ...others,
  ];
};

const read = ({ artifact, versions }: Fixture, version = versions.length): ArtifactVersion => ({
  artifactId: artifact.artifactId,
  type: artifact.type,
  title: artifact.title,
  mediaType: artifact.mediaType,
  version,
  createdAt: versions[version - 1]!.createdAt,
  bytes: versions[version - 1]!.content.length,
});

/** The API over `fixtures`, read anew on every call, so a story can publish between two reads. */
export function artifactsApi(fixtures: () => readonly Fixture[]): SessionArtifactsApi {
  const find = (artifactId: string) =>
    fixtures().find(({ artifact }) => artifact.artifactId === artifactId);

  return {
    list: () =>
      Promise.resolve({
        items: fixtures().map((fixture) => ({ ...fixture.artifact, ...read(fixture) })),
      }),
    version: (_sessionId, artifactId, version) => {
      const fixture = find(artifactId);
      const content = fixture?.versions[version - 1]?.content;
      if (!fixture || content === undefined) {
        return Promise.reject(
          new ApiError({
            kind: 'not-found',
            operation: 'sessions',
            outcome: 'not-applied',
            retryable: false,
          }),
        );
      }

      return Promise.resolve({
        artifact: read(fixture, version),
        versions: fixture.versions
          .map((item, index) => ({ version: index + 1, createdAt: item.createdAt }))
          .reverse(),
        ...(['image', 'html'].includes(fixture.artifact.type) ? {} : { text: content }),
      });
    },
    contentUrl: (_sessionId, artifactId, version) => {
      const fixture = find(artifactId);
      const content = fixture?.versions[version - 1]?.content ?? '';

      return fixture?.artifact.type === 'html'
        ? content
        : `data:image/svg+xml,${encodeURIComponent(content)}`;
    },
    exportUrl: () => 'data:text/html,',
  };
}

export const reference = (index: number, version?: number) =>
  artifactReference(read(artifactFixtures()[index]!, version));

/** The answers show the first three artifacts, an older version of the first and a missing one. */
export function artifactsSnapshot(): SessionSnapshot {
  const snapshot = sessionFixture();
  const entry = (
    ordinal: number,
    turn: number,
    kind: ConversationEntry['kind'],
    content: string,
  ): ConversationEntry => ({
    id: `artifact-entry-${ordinal}`,
    turnId: id(80 + turn),
    ordinal,
    revision: 1,
    kind,
    createdAt: at(turn === 1 ? '14:12' : '14:45'),
    text: { text: content, complete: true },
  });

  return {
    ...snapshot,
    session: { ...snapshot.session, title: 'Rezerwacja sal' },
    history: { hasOlder: false },
    entries: [
      entry(1, 1, 'request', 'Zaproponuj ekran rezerwacji sali i pokaż, jak przebiega.'),
      entry(
        2,
        1,
        'answer',
        [
          'Godziny stoją w siatce, więc zajęte widać od razu:',
          reference(0, 1),
          'Rezerwacja ma trzy kroki. Zajęta godzina wraca do wyboru:',
          reference(1),
          'Porównałem też trzy układy godzin.',
          reference(2),
        ].join('\n\n'),
      ),
      entry(3, 2, 'request', 'Dodaj podsumowanie wyboru nad przyciskiem.'),
      entry(
        4,
        2,
        'answer',
        [
          'Wybrana sala i godzina są teraz obok przycisku:',
          reference(0),
          'Reszta ekranu się nie zmieniła.',
        ].join('\n\n'),
      ),
    ],
  };
}

/** The conversation went on after the newer version, so that one is not at its end. */
export function continuedSnapshot(): SessionSnapshot {
  const snapshot = artifactsSnapshot();
  const [request, answer] = snapshot.entries;
  const more = [
    ['Co z długimi rezerwacjami?', 'Długa rezerwacja zajmuje kilka pól siatki.'],
    ['A z cyklicznymi?', 'Każdy termin ma swoją rezerwację.'],
    ['Kto może je odwołać?', 'Osoba, która je założyła, i opiekun sali.'],
    ['Czy sala może mieć przerwę?', 'Tak, zajęte godziny wyglądają wtedy tak samo.'],
    ['Co widać po rezerwacji?', 'Potwierdzenie z salą, dniem i godziną.'],
  ].flatMap(([question, reply], index): ConversationEntry[] => {
    const turnId = id(90 + index);

    return [
      {
        ...request!,
        id: `artifact-more-${index}-request`,
        turnId,
        ordinal: 5 + index * 2,
        text: { text: question!, complete: true },
      },
      {
        ...answer!,
        id: `artifact-more-${index}-answer`,
        turnId,
        ordinal: 6 + index * 2,
        text: { text: reply!, complete: true },
      },
    ];
  });

  return { ...snapshot, entries: [...snapshot.entries, ...more] };
}

export function artifactsSessionApi(
  fixtures: () => readonly Fixture[] = artifactFixtures,
  snapshot = artifactsSnapshot(),
): ManagedSessionsApi {
  return { ...fixtureApi(snapshot), artifacts: artifactsApi(fixtures) };
}
