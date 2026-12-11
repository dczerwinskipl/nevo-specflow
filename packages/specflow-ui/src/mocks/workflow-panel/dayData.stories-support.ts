import { useTranslation } from 'react-i18next';
import type { Ago } from './copy.stories-support';

/*
 * PRESENTATION MOCK ONLY: one consistent Specification ("Single sign-on", 12 Tasks) on an ordinary
 * working day and on a busy one. NOW, the Task list, progress, Sessions and the Task screen all
 * read this one fixture, so counts and names agree everywhere (owner review item 7).
 */

export type TaskState =
  | 'agent-working'
  | 'changes-requested'
  | 'awaiting-confirmation'
  | 'waiting-answer'
  | 'ready'
  | 'waiting-deps'
  | 'cannot-start'
  | 'draft'
  | 'done';

export type Provider = 'claude' | 'codex';

export interface DayTask {
  readonly key: string;
  readonly title: string;
  readonly type: 'Backend' | 'UI' | 'Spike';
  /** The step it is at (or goes to next). */
  readonly step: string;
  readonly state: TaskState;
  readonly attempt?: number;
  readonly provider?: Provider;
  readonly ago?: Ago;
  /** `waiting-deps`: the Task it waits for. */
  readonly waitingFor?: string;
  /** Completed: when (for Done ordering). */
  readonly doneAgo?: Ago;
}

export interface DaySession {
  readonly id: string;
  readonly title: string;
  readonly kind: 'task' | 'specification' | 'ad-hoc';
  readonly taskKey?: string;
  readonly step?: string;
  readonly attempt?: number;
  readonly provider: Provider;
  readonly ago: Ago;
  readonly active?: boolean;
  readonly attention?: boolean;
}

export type Day = 'ordinary' | 'busy';

export const SPEC = {
  title: 'Single sign-on',
  key: 'nevo-1',
  summary:
    'Employees sign in through the company identity provider and return to the project they had open.',
};

const done = (key: string, title: string, type: DayTask['type'], doneAgo: Ago): DayTask => ({
  key,
  title,
  type,
  step: 'Review',
  state: 'done',
  doneAgo,
});

const DONE: readonly DayTask[] = [
  done('t-01', 'Provider configuration', 'Backend', [4, 'day']),
  done('t-02', 'Login redirect to the identity provider', 'UI', [3, 'day']),
  done('t-03', 'Callback handler and state check', 'Backend', [2, 'day']),
  done('t-05', 'Session table migration', 'Backend', [2, 'hour']),
  done('t-06', 'Sign-out across tabs', 'UI', [1, 'day']),
];

export const FOCUS = {
  key: 't-04',
  title: 'Token exchange endpoint and session cookie',
  type: 'Backend' as const,
  summary: 'Exchange the provider code for a session, set the cookie and refresh it before expiry.',
};

function tasksOf(day: Day): readonly DayTask[] {
  const t04: DayTask = {
    key: FOCUS.key,
    title: FOCUS.title,
    type: 'Backend',
    step: 'Implementation',
    state: 'agent-working',
    attempt: 1,
    provider: 'claude',
    ago: [6, 'minute'],
  };
  if (day === 'ordinary') {
    return [
      t04,
      {
        key: 't-07',
        title: 'Return users to where they were',
        type: 'UI',
        step: 'Implementation',
        state: 'changes-requested',
        attempt: 2,
        ago: [2, 'hour'],
      },
      {
        key: 't-08',
        title: 'Sign-in button and provider redirect',
        type: 'UI',
        step: 'Design',
        state: 'ready',
      },
      {
        key: 't-09',
        title: 'Remember the last provider',
        type: 'UI',
        step: 'Design',
        state: 'ready',
      },
      {
        key: 't-10',
        title: 'Audit log of sign-in events',
        type: 'Backend',
        step: 'Design',
        state: 'ready',
      },
      {
        key: 't-11',
        title: 'Rate limits for sign-in',
        type: 'Backend',
        step: 'Design',
        state: 'waiting-deps',
        waitingFor: 't-04',
      },
      {
        key: 't-12',
        title: 'Session refresh before expiry',
        type: 'Backend',
        step: 'Design',
        state: 'waiting-deps',
        waitingFor: 't-04',
      },
      ...DONE,
    ];
  }

  return [
    {
      key: 't-08',
      title: 'Sign-in button and provider redirect',
      type: 'UI',
      step: 'Design',
      state: 'waiting-answer',
      attempt: 1,
      provider: 'claude',
      ago: [3, 'minute'],
    },
    {
      key: 't-07',
      title: 'Return users to where they were',
      type: 'UI',
      step: 'Review',
      state: 'awaiting-confirmation',
      attempt: 1,
      provider: 'codex',
      ago: [18, 'minute'],
    },
    {
      key: 't-11',
      title: 'Rate limits for sign-in',
      type: 'Backend',
      step: 'Design',
      state: 'cannot-start',
    },
    t04,
    {
      key: 't-09',
      title: 'Remember the last provider',
      type: 'UI',
      step: 'Design',
      state: 'ready',
    },
    {
      key: 't-10',
      title: 'Audit log of sign-in events',
      type: 'Backend',
      step: 'Design',
      state: 'ready',
    },
    {
      key: 't-12',
      title: 'Session refresh before expiry',
      type: 'Backend',
      step: 'Design',
      state: 'waiting-deps',
      waitingFor: 't-04',
    },
    ...DONE,
  ];
}

export const dayTasks = tasksOf;

/** A Task's title by its key (rows name the Task they wait for, never its id). */
export function titleOf(key: string | undefined): string {
  return tasksOf('ordinary').find((task) => task.key === key)?.title ?? key ?? '';
}

/** A question asked in a Session started from t-04's page (associated, not an attempt). */
export const TASK_QUESTION: DaySession = {
  id: 's6',
  title: 'Should the session cookie be SameSite=Lax or Strict for the callback?',
  kind: 'task',
  taskKey: 't-04',
  provider: 'codex',
  ago: [4, 'day'],
};

/** Drafts the breakdown produced (the Specification before its Tasks are approved). */
export function draftTasks(): readonly DayTask[] {
  return tasksOf('ordinary').map((task) => ({ ...task, state: 'draft' as const, step: 'Design' }));
}

/** Newest activity first; every row belongs to this Specification. */
export function daySessions(day: Day): readonly DaySession[] {
  const t04: DaySession = {
    id: 's1',
    title: FOCUS.title,
    kind: 'task',
    taskKey: 't-04',
    step: 'Implementation',
    attempt: 1,
    provider: 'claude',
    ago: [6, 'minute'],
    active: true,
  };
  const all: DaySession[] =
    day === 'ordinary'
      ? [
          t04,
          {
            id: 's2',
            title: 'Return users to where they were',
            kind: 'task',
            taskKey: 't-07',
            step: 'Review',
            attempt: 1,
            provider: 'codex',
            ago: [2, 'hour'],
          },
          {
            id: 's3',
            title:
              'Why does the callback lose the scroll position when the identity provider redirects back to a deep link?',
            kind: 'ad-hoc',
            provider: 'claude',
            ago: [1, 'day'],
          },
          {
            id: 's4',
            title: 'Break the solution down',
            kind: 'specification',
            step: 'Break the solution down',
            attempt: 2,
            provider: 'claude',
            ago: [3, 'day'],
          },
        ]
      : [
          {
            id: 's5',
            title: 'Sign-in button and provider redirect',
            kind: 'task',
            taskKey: 't-08',
            step: 'Design',
            attempt: 1,
            provider: 'claude',
            ago: [3, 'minute'],
            active: true,
            attention: true,
          },
          t04,
          {
            id: 's2',
            title: 'Return users to where they were',
            kind: 'task',
            taskKey: 't-07',
            step: 'Review',
            attempt: 1,
            provider: 'codex',
            ago: [18, 'minute'],
          },
          {
            id: 's3',
            title:
              'Why does the callback lose the scroll position when the identity provider redirects back to a deep link?',
            kind: 'ad-hoc',
            provider: 'claude',
            ago: [1, 'day'],
          },
        ];

  return all;
}

/** The whole Sessions collection (the Sessions page), newest activity first. */
export function allSessions(): readonly DaySession[] {
  const all: DaySession[] = [
    ...daySessions('ordinary'),
    TASK_QUESTION,
    {
      id: 's7',
      title: 'Session table migration',
      kind: 'task',
      taskKey: 't-05',
      step: 'Implementation',
      attempt: 1,
      provider: 'codex',
      ago: [3, 'day'],
    },
    {
      id: 's8',
      title: 'Solution',
      kind: 'specification',
      step: 'Solution',
      attempt: 1,
      provider: 'claude',
      ago: [5, 'day'],
    },
    {
      id: 's9',
      title: 'Requirements',
      kind: 'specification',
      step: 'Requirements',
      attempt: 1,
      provider: 'claude',
      ago: [6, 'day'],
    },
  ];

  return all.sort((a, b) => seconds(a.ago) - seconds(b.ago));
}

const UNIT: Partial<Record<Intl.RelativeTimeFormatUnit, number>> = {
  minute: 60,
  hour: 3600,
  day: 86400,
};
export const seconds = ([value, unit]: Ago) => value * (UNIT[unit] ?? 1);

/* ---------------------------------------------------------------------------------------------- */

export interface DayCopy {
  readonly state: (task: DayTask) => string;
  readonly overview: string;
  readonly tasks: string;
  readonly allTasks: string;
  readonly filterTasks: string;
  readonly newTask: string;
  readonly sessions: string;
  readonly allSessions: string;
  readonly newSession: string;
  readonly documents: string;
  readonly allDocuments: string;
  readonly newDocument: string;
  readonly details: string;
  readonly groups: {
    readonly started: string;
    readonly cannotStart: string;
    readonly ready: string;
    readonly waiting: string;
    readonly done: string;
    readonly drafts: string;
  };
  readonly needsYou: string;
  readonly inProgress: string;
  readonly next: string;
  readonly allReady: string;
  readonly lastCompleted: string;
  readonly earlierResults: (n: number) => string;
  readonly openSession: string;
  readonly stopAgent: string;
  readonly answer: string;
  readonly reviewResult: string;
  readonly runWithAgent: string;
  readonly editContext: string;
  readonly viewFeedback: string;
  readonly tasksDoneRest: (total: number) => string;
  readonly workingNow: (n: number) => string;
  readonly started: (n: number) => string;
  readonly readyCount: (n: number) => string;
  readonly waitingCount: (n: number) => string;
  readonly phases: {
    readonly preparation: string;
    readonly execution: string;
    readonly finish: string;
  };
  readonly kind: { readonly task: string; readonly specification: string; readonly adHoc: string };
  readonly active: string;
  readonly needsAttention: string;
  readonly attempt: (n: number) => string;
  readonly current: string;
  readonly archive: string;
  readonly taskFilter: (title: string) => string;
  readonly showAllSessions: string;
  readonly shownOf: (shown: number, total: number) => string;
  readonly dependsOn: string;
  readonly context: string;
  readonly contextEntries: (n: number) => string;
  readonly showAll: (n: number) => string;
  readonly notes: string;
  readonly allNotes: string;
  readonly newNote: string;
  readonly taskScope: string;
  readonly approved: string;
  readonly you: string;
  readonly specLabel: string;
  readonly taskLabel: (type: string) => string;
  readonly openSince: (ago: string) => string;
  readonly required: string;
  readonly open: string;
  readonly approvedDrafts: string;
  readonly reviewDrafts: string;
}

const enPlural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

const en: DayCopy = {
  state: (task) =>
    ({
      'agent-working': 'Agent working',
      'changes-requested': 'Changes requested',
      'awaiting-confirmation': 'Result waits for your confirmation',
      'waiting-answer': 'Waiting for your answer',
      ready: 'Ready to start',
      'waiting-deps': `Waiting for ${titleOf(task.waitingFor)}`,
      'cannot-start': 'Cannot start: a context entry is missing',
      draft: 'Draft · needs approval',
      done: 'Done',
    })[task.state],
  overview: 'Overview',
  tasks: 'Tasks',
  allTasks: 'All tasks',
  filterTasks: 'Filter tasks',
  newTask: 'New task',
  sessions: 'Sessions',
  allSessions: 'All sessions',
  newSession: 'New session',
  documents: 'Documents',
  allDocuments: 'All documents',
  newDocument: 'New document',
  details: 'Details',
  groups: {
    started: 'In progress',
    cannotStart: 'Cannot start',
    ready: 'Ready to start',
    waiting: 'Waiting',
    done: 'Done',
    drafts: 'Needs approval',
  },
  needsYou: 'Needs you',
  inProgress: 'In progress',
  next: 'Next',
  allReady: 'All ready tasks',
  lastCompleted: 'Last completed',
  earlierResults: (n) => enPlural(n, 'earlier result', 'earlier results'),
  openSession: 'Open session',
  stopAgent: 'Stop agent',
  answer: 'Answer the question',
  reviewResult: 'Review result',
  runWithAgent: 'Run with agent',
  editContext: 'Edit context',
  viewFeedback: 'View feedback',
  tasksDoneRest: (total) => `of ${total} tasks done`,
  workingNow: (n) => `${n} working now`,
  started: (n) => `${n} started`,
  readyCount: (n) => `${n} ready to start`,
  waitingCount: (n) => `${n} waiting`,
  phases: { preparation: 'Preparation', execution: 'Execution', finish: 'Finish' },
  kind: { task: 'Task', specification: 'Specification', adHoc: 'Ad hoc' },
  active: 'Active',
  needsAttention: 'Needs your attention',
  attempt: (n) => `attempt ${n}`,
  current: 'Current',
  archive: 'Archive',
  taskFilter: (title) => `Task: ${title}`,
  showAllSessions: 'Show all sessions',
  shownOf: (shown, total) => `${shown} of ${total} sessions`,
  dependsOn: 'Depends on',
  context: 'Context',
  contextEntries: (n) => enPlural(n, 'entry', 'entries'),
  showAll: (n) => `Show all ${n}`,
  notes: 'Notes',
  allNotes: 'All notes',
  newNote: 'New note',
  taskScope: 'Task scope',
  approved: 'Approved',
  you: 'You',
  specLabel: 'Specification',
  taskLabel: (type) => `Task · ${type}`,
  openSince: (ago) => `Open · ${ago}`,
  required: 'required',
  open: 'Open',
  approvedDrafts: 'Breakdown ready',
  reviewDrafts: 'Review the drafts',
};

const plRules = new Intl.PluralRules('pl');
const plPlural = (n: number, one: string, few: string, many: string) => {
  const rule = plRules.select(n);

  return `${n} ${rule === 'one' ? one : rule === 'few' ? few : many}`;
};

const pl: DayCopy = {
  state: (task) =>
    ({
      'agent-working': 'Agent pracuje',
      'changes-requested': 'Poproszono o zmiany',
      'awaiting-confirmation': 'Wynik czeka na twoje zatwierdzenie',
      'waiting-answer': 'Czeka na twoją odpowiedź',
      ready: 'Gotowe do startu',
      'waiting-deps': `Czeka na: ${titleOf(task.waitingFor)}`,
      'cannot-start': 'Nie może wystartować: brak wpisu kontekstu',
      draft: 'Szkic · wymaga zatwierdzenia',
      done: 'Wykonane',
    })[task.state],
  overview: 'Przegląd',
  tasks: 'Zadania',
  allTasks: 'Wszystkie zadania',
  filterTasks: 'Filtruj zadania',
  newTask: 'Nowe zadanie',
  sessions: 'Sesje',
  allSessions: 'Wszystkie sesje',
  newSession: 'Nowa sesja',
  documents: 'Dokumenty',
  allDocuments: 'Wszystkie dokumenty',
  newDocument: 'Nowy dokument',
  details: 'Szczegóły',
  groups: {
    started: 'W toku',
    cannotStart: 'Nie może wystartować',
    ready: 'Gotowe do startu',
    waiting: 'Czekają',
    done: 'Wykonane',
    drafts: 'Do zatwierdzenia',
  },
  needsYou: 'Czeka na ciebie',
  inProgress: 'W toku',
  next: 'Dalej',
  allReady: 'Wszystkie gotowe zadania',
  lastCompleted: 'Ostatnio zakończone',
  earlierResults: (n) =>
    plPlural(n, 'wcześniejszy wynik', 'wcześniejsze wyniki', 'wcześniejszych wyników'),
  openSession: 'Otwórz sesję',
  stopAgent: 'Zatrzymaj agenta',
  answer: 'Odpowiedz na pytanie',
  reviewResult: 'Przejrzyj wynik',
  runWithAgent: 'Uruchom z agentem',
  editContext: 'Edytuj kontekst',
  viewFeedback: 'Zobacz uwagi',
  tasksDoneRest: (total) => `z ${total} zadań wykonanych`,
  workingNow: (n) => `${n} w pracy teraz`,
  started: (n) => plPlural(n, 'rozpoczęte', 'rozpoczęte', 'rozpoczętych'),
  readyCount: (n) => `${n} gotowe do startu`,
  waitingCount: (n) => `${n} czeka`,
  phases: { preparation: 'Przygotowanie', execution: 'Realizacja', finish: 'Zakończenie' },
  kind: { task: 'Zadanie', specification: 'Specyfikacja', adHoc: 'Doraźna' },
  active: 'Aktywna',
  needsAttention: 'Wymaga uwagi',
  attempt: (n) => `podejście ${n}`,
  current: 'Bieżące',
  archive: 'Archiwum',
  taskFilter: (title) => `Zadanie: ${title}`,
  showAllSessions: 'Pokaż wszystkie sesje',
  shownOf: (shown, total) => `${shown} z ${total} sesji`,
  dependsOn: 'Zależy od',
  context: 'Kontekst',
  contextEntries: (n) => plPlural(n, 'wpis', 'wpisy', 'wpisów'),
  showAll: (n) => `Pokaż wszystkie (${n})`,
  notes: 'Notatki',
  allNotes: 'Wszystkie notatki',
  newNote: 'Nowa notatka',
  taskScope: 'Zakres zadania',
  approved: 'Zatwierdzone',
  you: 'Ty',
  specLabel: 'Specyfikacja',
  taskLabel: (type) => `Zadanie · ${type}`,
  openSince: (ago) => `Otwarta · ${ago}`,
  required: 'wymagany',
  open: 'Otwarta',
  approvedDrafts: 'Podział gotowy',
  reviewDrafts: 'Przejrzyj szkice',
};

export function useDayCopy(): DayCopy {
  const { i18n } = useTranslation();

  return i18n.language.startsWith('pl') ? pl : en;
}
