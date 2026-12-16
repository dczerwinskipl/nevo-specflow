import type {
  ActivityEvent,
  AttentionItem,
  DocumentItem,
  RepoContext,
  SessionSummary,
  SpecificationWorkspaceData,
  TaskGroup,
} from '../../../src/features/specs/read-model/model';
import type { TaskItem } from '../../../src/features/tasks/read-model';
import type { TaskListEntry } from '@nevo/specflow-contracts/tasks';

export type SpecificationScenario =
  | 'working'
  | 'empty'
  | 'preparing'
  | 'no-git'
  | 'git-conflict'
  | 'git-unknown'
  | 'git-stale'
  | 'extensions';

export const defaultTaskGroups: readonly TaskGroup[] = [
  {
    id: 'implementation',
    name: 'Implementacja',
    tasks: [
      {
        id: 'TASK-03',
        title: 'Obsługa odświeżania uprawnień w długotrwałej sesji użytkownika',
        status: 'Weryfikacja',
        lifecycle: 'blocked',
        attention: true,
        additionalInfo: 'Wymaga decyzji',
        group: 'implementation',
        purpose:
          'Preserve user context after session refresh and handle permission changes explicitly, without losing initiated operations.',
        acceptanceCriteria: [
          'Form content remains accessible.',
          'Permission change does not automatically approve new operation.',
          'Concurrent requests respect shared refresh result.',
        ],
        workflow:
          'Sample task projection: Weryfikacja. Available actions and requirements originate from backend.',
        evidence: [{ label: 'Review summary →' }, { label: 'Verification result →' }],
        relatedSessions: [{ id: 'review', title: 'Security scenarios review →' }],
        history: ['Scope preparation → execution → review; sample events.'],
      },
      {
        id: 'TASK-04',
        title: 'Komunikat o wygasającym dostępie',
        status: 'Implementacja',
        lifecycle: 'in_progress',
        additionalInfo: 'Agent pracuje',
        group: 'implementation',
        purpose: 'Wyświetlanie użytkownikowi powiadomienia o zbliżającym się wygaśnięciu sesji.',
        acceptanceCriteria: ['Ostrzeżenie pojawia się na 60 sekund przed wygaśnięciem.'],
      },
      {
        id: 'TASK-05',
        title: 'Przywrócenie kontekstu po ponownym zalogowaniu',
        status: 'Gotowe',
        lifecycle: 'pending',
        additionalInfo: 'Czeka na TASK-03',
        group: 'implementation',
        purpose:
          'Automatyczne przywrócenie otwartych formularzy i widoków po ponownym uwierzytelnieniu.',
      },
    ],
  },
  {
    id: 'verification',
    name: 'Weryfikacja i domknięcie',
    tasks: [
      {
        id: 'TASK-06',
        title: 'Scenariusze integracyjne dla równoległych żądań odświeżających token dostępu',
        status: 'Przygotowanie',
        lifecycle: 'pending',
        additionalInfo: 'Draft',
        group: 'verification',
      },
      {
        id: 'TASK-07',
        title: 'Przegląd dokumentacji i uzgodnienie warunków wdrożenia',
        status: 'Review',
        lifecycle: 'pending',
        additionalInfo: 'Gotowe do pracy',
        group: 'verification',
      },
    ],
  },
  {
    id: 'done',
    name: 'Ukończone',
    tasks: [
      {
        id: 'TASK-01',
        title: 'Model uprawnień',
        status: 'Ukończone',
        lifecycle: 'completed',
        additionalInfo: 'Model przyjęty',
        group: 'done',
      },
      {
        id: 'TASK-02',
        title: 'Kontrakt odświeżania sesji',
        status: 'Ukończone',
        lifecycle: 'completed',
        additionalInfo: 'Kontrakt API',
        group: 'done',
      },
    ],
  },
];

export const defaultDocuments: readonly DocumentItem[] = [
  {
    id: 'spec',
    title: 'Specyfikacja',
    kind: 'Główny opis zmiany',
    summary: 'Główny dokument specyfikacji opisujący zachowanie i kryteria.',
    sections: [
      {
        heading: 'Cel i zakres',
        content:
          'Utrzymać kontekst pracy po odświeżeniu sesji, bez ponownego logowania i utraty rozpoczętych operacji.',
      },
      {
        heading: 'Kluczowe założenia',
        content: 'Brak utraty wprowadzonych danych formularzy w przypadku utraty połączenia.',
      },
      {
        heading: 'Kryteria akceptacji',
        items: [
          'Sesja odnawia się w tle bez przeładowywania widoku.',
          'Wszystkie aktywne drafty są zachowywane w pamięci podręcznej.',
          'W przypadku unieważnienia uprawnień użytkownik otrzymuje czytelny komunikat.',
        ],
      },
      {
        heading: 'Otwarte decyzje',
        content:
          'Rozstrzygnięcie zachowania równoległych żądań po utracie uprawnień administracyjnych.',
      },
    ],
  },
  {
    id: 'auth',
    title: 'Obszar: uwierzytelnianie',
    kind: 'Kontekst obszaru',
    summary: 'Architektura i wymagania bezpieczeństwa modułu sesji.',
  },
  {
    id: 'api',
    title: 'Obszar: API i kompatybilność klientów',
    kind: 'Kontekst obszaru',
    summary: 'Kontrakty żądań i nagłówków uwierzytelniających.',
  },
  {
    id: 'architecture',
    title: 'Draft architektury odświeżania sesji i rozstrzygania równoległych żądań',
    kind: 'Propozycja architektury',
    summary: 'Szczegółowy model synchronizacji wątków klienta.',
  },
  {
    id: 'requirements',
    title: 'Kryteria akceptacji i scenariusze brzegowe',
    kind: 'Wymagania',
    summary: 'Zestawienie testów i warunków brzegowych.',
  },
];

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** Workspace Session rows as the read model maps them (effective status, agent, update time). */
export const defaultSessions: readonly SessionSummary[] = [
  {
    id: 'recent',
    title: 'Implementacja odświeżania sesji',
    navigationStatus: 'active',
    activityCode: 'active',
    activity: { label: '', tone: 'info', icon: 'loader', animate: true },
    taskCount: 3,
    updatedAt: minutesAgo(5),
    lastActivityAt: minutesAgo(5),
    providerId: 'claude',
    providerTitle: 'Claude',
    modelId: 'claude-opus-4-1',
    modelTitle: 'Opus 4.1',
  },
  {
    id: 'review',
    title: 'Przegląd scenariuszy bezpieczeństwa',
    navigationStatus: 'attention',
    activityCode: 'attention',
    activity: { label: '', tone: 'attention', icon: 'triangle-alert' },
    taskCount: 1,
    updatedAt: minutesAgo(10),
    lastActivityAt: minutesAgo(10),
    providerId: 'codex',
    providerTitle: 'Codex',
    modelId: 'gpt-5.2-codex',
    modelTitle: 'GPT-5.2-Codex',
  },
  {
    id: 'scope',
    title: 'Dopracowanie zakresu i dokumentów',
    navigationStatus: 'quiet',
    taskCount: 0,
    updatedAt: minutesAgo(60),
    lastActivityAt: minutesAgo(60),
    providerId: 'antigravity',
    providerTitle: 'Antigravity',
    modelId: 'gemini-3-pro',
    modelTitle: 'Gemini 3 Pro',
  },
  {
    id: 'api-compat',
    title: 'Rozszerzenie scenariuszy API o zgodność ze starszym klientem',
    navigationStatus: 'quiet',
    taskCount: 0,
    updatedAt: minutesAgo(120),
    lastActivityAt: minutesAgo(120),
    providerId: 'claude',
    providerTitle: 'Claude',
    modelId: 'claude-sonnet-4-5',
    modelTitle: 'Sonnet 4.5',
  },
];

export const defaultActivityEvents: readonly ActivityEvent[] = [
  {
    id: 'act-1',
    time: '5 min temu',
    title: 'Rozpoczęto wykonanie TASK-04',
    description: 'Implementer · bieżąca sesja',
    kind: 'task',
    targetId: 'TASK-04',
  },
  {
    id: 'act-2',
    time: '10 min temu',
    title: 'Agent poprosił o doprecyzowanie zakresu',
    description: 'Sesja review czeka na odpowiedź',
    kind: 'session',
    targetId: 'review',
  },
  {
    id: 'act-3',
    time: '20 min temu',
    title: 'Zakończono review TASK-03',
    description: 'Pozostała decyzja właściciela',
    kind: 'task',
    targetId: 'TASK-03',
  },
  {
    id: 'act-4',
    time: '35 min temu',
    title: 'Dodano TASK-05 do zakresu',
    description: 'Rozmowa o rozszerzeniu specyfikacji',
    kind: 'task',
    targetId: 'TASK-05',
  },
  {
    id: 'act-5',
    time: '1 godz. temu',
    title: 'Zaktualizowano draft architektury',
    description: 'Dokumenty tej specyfikacji',
    kind: 'doc',
    targetId: 'architecture',
  },
];

export function createSpecificationWorkspaceFixture(
  scenario: SpecificationScenario = 'working',
  specId = 'UI-1234',
): SpecificationWorkspaceData {
  const isPreparing = scenario === 'preparing';
  const isEmpty = scenario === 'empty';
  const hasGit = scenario !== 'no-git' && !isEmpty;

  const attentionItems: AttentionItem[] = [];

  if (!isEmpty && !isPreparing) {
    attentionItems.push({
      id: 'att-task',
      kind: 'task',
      title: 'TASK-03 · Rozstrzygnij zachowanie po cofnięciu uprawnień',
      reason: 'Review wymaga decyzji właściciela',
      actionLabel: 'Podgląd zadania',
      targetId: 'TASK-03',
    });
    attentionItems.push({
      id: 'att-session',
      kind: 'session',
      title: 'Sesja „Przegląd scenariuszy bezpieczeństwa”',
      reason: 'Agent czeka na odpowiedź dotyczącą zakresu',
      actionLabel: 'Otwórz sesję',
      targetId: 'review',
    });

    if (scenario === 'git-conflict') {
      attentionItems.push({
        id: 'att-git',
        kind: 'git',
        title: 'Worktree ma nierozwiązane konflikty',
        reason: '2 pliki · potrzebna reakcja przed dalszą integracją',
        actionLabel: 'Sprawdź konflikty',
      });
    }
  }

  let repoContext: RepoContext | undefined;
  if (hasGit) {
    repoContext = {
      repositoryName: 'crm',
      branch: 'feature/session-refresh',
      baseBranch: 'main',
      uncommittedCount: scenario === 'git-unknown' ? undefined : 4,
      syncStatus:
        scenario === 'git-unknown'
          ? 'Brak danych'
          : scenario === 'git-conflict'
            ? '1 commit przed upstream · 2 za'
            : '1 commit przed upstream',
      conflictStatus:
        scenario === 'git-unknown'
          ? 'nieznane'
          : scenario === 'git-conflict'
            ? '2 pliki z nierozwiązanymi konfliktami'
            : 'Brak konfliktów lokalnych',
      linkedPr: {
        number: 128,
        title: 'Odświeżanie sesji i zachowanie kontekstu',
      },
      otherPrs: [
        {
          number: 119,
          title: 'Model uprawnień',
          status: 'scalony',
        },
      ],
      isDirty: scenario !== 'git-unknown',
      freshness:
        scenario === 'git-unknown' ? 'unknown' : scenario === 'git-stale' ? 'stale' : 'fresh',
    };
  }

  const taskGroups: readonly TaskGroup[] = isEmpty
    ? []
    : isPreparing
      ? [
          {
            id: 'preparation',
            name: 'Przygotowanie do review',
            tasks: defaultTaskGroups.flatMap((g) => g.tasks),
          },
        ]
      : defaultTaskGroups;

  const activityEvents: readonly ActivityEvent[] = isEmpty
    ? [
        {
          id: 'act-init',
          time: 'Teraz',
          title: 'Utworzono specyfikację',
          description: 'Scaffold gotowy do uzupełnienia',
          kind: 'info',
        },
      ]
    : defaultActivityEvents;

  const changes = hasGit
    ? {
        base: [
          'src/auth/refreshSession.ts',
          'src/auth/refreshSession.integration.test.ts',
          'src/ui/SessionExpiredNotice.tsx',
          'docs/areas/authentication.md',
        ],
        uncommitted: ['src/auth/refreshSession.ts', 'src/ui/SessionExpiredNotice.tsx'],
        mr: ['src/auth/refreshSession.ts', 'src/auth/refreshSession.integration.test.ts'],
      }
    : undefined;

  return {
    id: specId,
    title: 'Odświeżanie sesji i zachowanie kontekstu użytkownika',
    intro:
      'Utrzymać kontekst pracy po odświeżeniu sesji, bez ponownego logowania i utraty rozpoczętych operacji.',
    isEmpty,
    isPreparing,
    hasGit,
    hasCheckout: hasGit,
    attentionItems: attentionItems.filter((item) => item.kind === 'specification'),
    featureAttention: {
      tasks: {
        state: 'available',
        items: attentionItems.filter((item) => item.kind === 'task'),
      },
      sessions: {
        state: 'available',
        items: attentionItems.filter((item) => item.kind === 'session'),
      },
      git: hasGit
        ? { state: 'available', items: attentionItems.filter((item) => item.kind === 'git') }
        : { state: 'unavailable', reason: 'not_implemented' },
    },
    repoContext,
    resumeSession: isEmpty ? undefined : defaultSessions[0],
    taskGroups,
    documents: isEmpty ? [] : defaultDocuments,
    sessions: isEmpty ? [] : defaultSessions,
    activityEvents,
    completedTasksCount: isEmpty ? 0 : 2,
    totalTasksCount: isEmpty ? 0 : 7,
    taskProgress: isEmpty ? { completed: 0, total: 0 } : { completed: 2, total: 7 },
    taskOverview: fixtureTaskOverview(taskGroups),
    changes,
  };
}

/** The presented status id of a fixture Task without its own (the Runtime presents only these). */
const PRESENTED_STATUS = {
  pending: 'ready',
  in_progress: 'in-progress',
  completed: 'completed',
  blocked: 'blocked',
} as const;

/** A fixture Task as the Runtime's Overview preview (and Tasks page) row; neutral facts only. */
function previewRow(task: TaskItem): TaskListEntry {
  const lifecycle = task.lifecycle ?? task.statusCode ?? 'pending';

  return {
    id: task.id,
    title: task.title,
    type: { id: 'task', title: task.typeTitle ?? 'Task' },
    dependsOn: [...(task.dependsOn ?? [])],
    status: { id: task.statusId ?? PRESENTED_STATUS[lifecycle], label: task.status, lifecycle },
    facts: {
      preparation: task.statusId === 'draft' ? 'draft' : 'ready',
      escalated: false,
      position:
        lifecycle === 'completed'
          ? { state: 'terminal', outcome: 'completed' }
          : lifecycle === 'in_progress'
            ? { state: 'active', step: 'implement', attempt: 1 }
            : { state: 'not-started' },
      startable: false,
      startBlockers: [],
      definitionChanged: false,
    },
  };
}

/**
 * The Overview summary as the Runtime sends it for these groups: Ukończone compact, the others
 * rows with up to two Tasks, each as its Tasks page row.
 */
export function fixtureTaskOverview(
  groups: readonly TaskGroup[],
): NonNullable<SpecificationWorkspaceData['taskOverview']> {
  const compact = (group: TaskGroup) =>
    (group.summary ?? (group.id === 'done' ? 'compact' : 'row')) === 'compact';

  return {
    rows: groups
      .filter((group) => !compact(group) && group.tasks.length > 0)
      .map((group) => ({
        groupId: group.id,
        name: group.name,
        count: group.tasks.length,
        tasks: group.tasks.slice(0, 2).map(previewRow),
        more: Math.max(0, group.tasks.length - 2),
      })),
    compact: groups
      .filter((group) => compact(group) && group.tasks.length > 0)
      .map((group) => ({ groupId: group.id, name: group.name, count: group.tasks.length })),
  };
}
