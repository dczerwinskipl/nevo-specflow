import { useTranslation } from 'react-i18next';

/*
 * PRESENTATION MOCK ONLY: the Workflow panel's copy in English and Polish. Step titles and result
 * labels are workflow data and stay as the definition names them.
 */

export type Ago = readonly [number, Intl.RelativeTimeFormatUnit];

export interface Copy {
  readonly locale: 'en' | 'pl';
  readonly panelTitle: string;
  readonly stepOf: (index: number, total: number) => string;
  readonly current: string;
  readonly waitingForYou: string;
  readonly you: string;
  readonly ago: (ago: Ago) => string;
  readonly attempt: (n: number) => string;
  readonly attempts: (n: number) => string;
  readonly youWorking: string;
  readonly personWorking: (name: string) => string;
  readonly agentWorking: string;
  readonly since: (ago: Ago) => string;
  readonly whenFinishes: string;
  readonly whenFinishesAgent: string;
  readonly then: string;
  readonly automatically: string;
  readonly end: string;
  readonly waitGoal: string;
  readonly tasksOpen: (open: number, total: number) => string;
  readonly seeTasks: string;
  readonly returnTo: (step: string) => string;
  readonly returnEarlier: string;
  readonly startAgain: (step: string) => string;
  readonly returnHelp: string;
  readonly returnHelpChoose: (steps: readonly string[]) => string;
  readonly restartHelp: string;
  readonly held: Record<Held, string>;
  readonly sentBack: (result: string, from: string) => string;
  readonly returnedBy: (who: string, from: string) => string;
  readonly viewFeedback: string;
  readonly proposal: string;
  readonly decideInNow: string;
  readonly notReached: string;
  readonly ranBefore: string;
  readonly unknownSteps: string;
  readonly history: string;
  readonly historyHelp: string;
  readonly details: string;
  readonly detailsWorkflow: string;
  readonly detailsVersion: string;
  readonly detailsRevision: string;
  readonly detailsStepIds: string;
  readonly showAttempts: (n: number) => string;
  readonly hideAttempts: string;
  readonly earlierAttempts: (n: number) => string;
  readonly finishedAgo: (ago: Ago) => string;
  readonly stepsLabel: string;
  readonly statusCurrentStep: string;
  readonly backTo: (target: string) => string;
  readonly overview: string;
  readonly now: string;
  readonly workflow: string;
  readonly inProgress: string;
  readonly needsYou: string;
  readonly finishStep: string;
  readonly confirm: string;
  readonly reject: string;
  readonly openSession: string;
  readonly stopAgent: string;
  readonly lastCompleted: string;
  readonly resultWaits: string;
  readonly taskLabel: string;
  readonly taskScope: string;
  readonly sessions: string;
  readonly tasksDone: (done: number, total: number) => string;
  readonly progressCounts: (inProgress: number, ready: number) => string;
  readonly specLabel: string;
}

export type Held =
  'stale' | 'attempt-commit' | 'agent-stopping' | 'outcome-unknown' | 'return-requested';

const rtf = (locale: string) => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

const list = (items: readonly string[], locale: 'en' | 'pl') =>
  new Intl.ListFormat(locale, { type: 'disjunction' }).format(items);

const plRules = new Intl.PluralRules('pl');
const plPlural = (n: number, one: string, few: string, many: string) => {
  const rule = plRules.select(n);

  return rule === 'one' ? one : rule === 'few' ? few : many;
};

const en: Copy = {
  locale: 'en',
  panelTitle: 'Workflow',
  stepOf: (index, total) => `Step ${index} of ${total}`,
  current: 'Current',
  waitingForYou: 'Waits for you',
  you: 'You',
  ago: ([value, unit]) => rtf('en').format(-value, unit),
  attempt: (n) => `Attempt ${n}`,
  attempts: (n) => `${n} attempts`,
  youWorking: 'You’re working on it',
  personWorking: (name) => `${name} is working on it`,
  agentWorking: 'Agent working',
  since: (ago) => `since ${rtf('en').format(-ago[0], ago[1])}`,
  whenFinishes: 'When you finish it, it goes on with one of these',
  whenFinishesAgent: 'When the agent finishes it, it goes on with one of these',
  then: 'Then',
  automatically: 'automatically',
  end: 'Finish',
  waitGoal: 'Continues automatically when every task is done or cancelled.',
  tasksOpen: (open, total) => `${open} of ${total} tasks still open`,
  seeTasks: 'See tasks',
  returnTo: (step) => `Return to ${step}`,
  returnEarlier: 'Return to an earlier step',
  startAgain: (step) => `Start ${step} again`,
  returnHelp: 'You give a reason first; nothing changes until you confirm.',
  returnHelpChoose: (steps) =>
    `You choose ${list(steps, 'en')} and give a reason; nothing changes until you confirm.`,
  restartHelp: 'Ends this attempt without a result and starts a new one. You give a reason first.',
  held: {
    stale: 'Not available now: waits until the page can be read again.',
    'attempt-commit': 'Not available now: waits until the agent’s work is committed.',
    'agent-stopping': 'Not available now: waits until the agent has stopped.',
    'outcome-unknown': 'Not available now: waits until the agent’s outcome is known.',
    'return-requested': 'A return is already requested; it applies once the agent has stopped.',
  },
  sentBack: (result, from) => `Back here: ${result} in ${from}`,
  returnedBy: (who, from) => `Back here: ${who} returned it from ${from}`,
  viewFeedback: 'View feedback',
  proposal: 'The agent finished with',
  decideInNow: 'Confirm or reject it in Now.',
  notReached: 'Not reached yet',
  ranBefore: 'Ran before',
  unknownSteps: 'Its results are shown once the run reaches it.',
  history: 'Execution history',
  historyHelp: 'Every attempt and return, with feedback',
  details: 'Definition details',
  detailsWorkflow: 'Workflow',
  detailsVersion: 'Version',
  detailsRevision: 'Revision',
  detailsStepIds: 'Step ids',
  showAttempts: (n) => `${n} attempts`,
  hideAttempts: 'Hide attempts',
  earlierAttempts: (n) => (n === 1 ? '1 earlier attempt' : `${n} earlier attempts`),
  finishedAgo: (ago) => `finished ${rtf('en').format(-ago[0], ago[1])}`,
  stepsLabel: 'Steps',
  statusCurrentStep: 'current step',
  backTo: (target) => `Back to ${target}`,
  overview: 'Overview',
  now: 'Now',
  workflow: 'Workflow',
  inProgress: 'In progress',
  needsYou: 'Needs you',
  finishStep: 'Finish step',
  confirm: 'Confirm',
  reject: 'Reject',
  openSession: 'Open session',
  stopAgent: 'Stop agent',
  lastCompleted: 'Last completed',
  resultWaits: 'Result waits for your confirmation',
  taskLabel: 'Task · UI',
  taskScope: 'Task scope',
  sessions: 'Sessions',
  tasksDone: (done, total) => `${done} of ${total} tasks done`,
  progressCounts: (inProgress, ready) => `${inProgress} in progress · ${ready} ready to start`,
  specLabel: 'Specification',
};

const pl: Copy = {
  locale: 'pl',
  panelTitle: 'Przepływ pracy',
  stepOf: (index, total) => `Krok ${index} z ${total}`,
  current: 'Bieżący',
  waitingForYou: 'Czeka na ciebie',
  you: 'Ty',
  ago: ([value, unit]) => rtf('pl').format(-value, unit),
  attempt: (n) => `Podejście ${n}`,
  attempts: (n) => `${n} ${plPlural(n, 'podejście', 'podejścia', 'podejść')}`,
  youWorking: 'Pracujesz nad tym',
  personWorking: (name) => `${name} nad tym pracuje`,
  agentWorking: 'Agent pracuje',
  since: (ago) => `zaczęte ${rtf('pl').format(-ago[0], ago[1])}`,
  whenFinishes: 'Gdy go zakończysz, przejdzie dalej jednym z wyników',
  whenFinishesAgent: 'Gdy agent go zakończy, przejdzie dalej jednym z wyników',
  then: 'Potem',
  automatically: 'automatycznie',
  end: 'Koniec',
  waitGoal: 'Przejdzie dalej automatycznie, gdy każde zadanie będzie wykonane lub anulowane.',
  tasksOpen: (open, total) => `${open} z ${total} zadań wciąż otwartych`,
  seeTasks: 'Zobacz zadania',
  returnTo: (step) => `Wróć do: ${step}`,
  returnEarlier: 'Wróć do wcześniejszego kroku',
  startAgain: (step) => `Zacznij ${step} od nowa`,
  returnHelp: 'Najpierw podajesz powód; nic się nie zmieni, dopóki nie potwierdzisz.',
  returnHelpChoose: (steps) =>
    `Wybierasz ${list(steps, 'pl')} i podajesz powód; nic się nie zmieni, dopóki nie potwierdzisz.`,
  restartHelp: 'Kończy to podejście bez wyniku i zaczyna nowe. Najpierw podajesz powód.',
  held: {
    stale: 'Teraz niedostępne: poczeka, aż stronę da się odczytać ponownie.',
    'attempt-commit': 'Teraz niedostępne: poczeka, aż praca agenta zostanie zacommitowana.',
    'agent-stopping': 'Teraz niedostępne: poczeka, aż agent się zatrzyma.',
    'outcome-unknown': 'Teraz niedostępne: poczeka, aż wynik agenta będzie znany.',
    'return-requested': 'Powrót jest już zlecony; zadziała, gdy agent się zatrzyma.',
  },
  sentBack: (result, from) => `Wróciło tu: ${result} w kroku ${from}`,
  returnedBy: (who, from) => `Wróciło tu: ${who} cofnął z kroku ${from}`,
  viewFeedback: 'Zobacz uwagi',
  proposal: 'Agent zakończył z wynikiem',
  decideInNow: 'Zatwierdź albo odrzuć go w sekcji Teraz.',
  notReached: 'Jeszcze nie osiągnięty',
  ranBefore: 'Było już',
  unknownSteps: 'Jego wyniki pokażą się, gdy proces do niego dojdzie.',
  history: 'Historia wykonania',
  historyHelp: 'Każde podejście i powrót, z uwagami',
  details: 'Szczegóły definicji',
  detailsWorkflow: 'Przepływ pracy',
  detailsVersion: 'Wersja',
  detailsRevision: 'Rewizja',
  detailsStepIds: 'Identyfikatory kroków',
  showAttempts: (n) => `${n} ${plPlural(n, 'podejście', 'podejścia', 'podejść')}`,
  hideAttempts: 'Ukryj podejścia',
  earlierAttempts: (n) =>
    `${n} ${plPlural(n, 'wcześniejsze podejście', 'wcześniejsze podejścia', 'wcześniejszych podejść')}`,
  finishedAgo: (ago) => `zakończone ${rtf('pl').format(-ago[0], ago[1])}`,
  stepsLabel: 'Kroki',
  statusCurrentStep: 'bieżący krok',
  backTo: (target) => `Wróć do: ${target}`,
  overview: 'Przegląd',
  now: 'Teraz',
  workflow: 'Przepływ pracy',
  inProgress: 'W toku',
  needsYou: 'Czeka na ciebie',
  finishStep: 'Zakończ krok',
  confirm: 'Zatwierdź',
  reject: 'Odrzuć',
  openSession: 'Otwórz sesję',
  stopAgent: 'Zatrzymaj agenta',
  lastCompleted: 'Ostatnio zakończone',
  resultWaits: 'Wynik czeka na twoje zatwierdzenie',
  taskLabel: 'Zadanie · UI',
  taskScope: 'Zakres zadania',
  sessions: 'Sesje',
  tasksDone: (done, total) => `${done} z ${total} zadań wykonanych`,
  progressCounts: (inProgress, ready) => `${inProgress} w toku · ${ready} gotowe do startu`,
  specLabel: 'Specyfikacja',
};

export function useCopy(): Copy {
  const { i18n } = useTranslation();

  return i18n.language.startsWith('pl') ? pl : en;
}
