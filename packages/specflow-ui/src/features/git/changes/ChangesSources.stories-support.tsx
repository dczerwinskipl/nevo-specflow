import { useEffect, useMemo, useRef } from 'react';
import type { WorktreeChanges } from '@nevo/specflow-contracts/documents';
import {
  AppShell,
  AppWorkspace,
  AppWorkspaceProvider,
  WorkspaceHeader,
  WorkspaceHeaderIdentity,
  useSecondaryNavigation,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { FAKE_SHA, createFakeCommitChangesApi, fakeWorktree } from './api.stories-support';
import { ChangesViewer } from './ChangesViewer';
import { StoryProviders } from './ChangesViewer.stories-support';
import { changesStack } from './changesStack';
import { useChangesTitle, type ChangesIdentity } from './identity/identity';
import type { ChangesSource } from './source';

/*
 * The sources of the Repository page (uncommitted files, a conflict, a pull request) as that page
 * shows them: in a pane whose header names what is open, and pushed on a phone.
 */

const SPEC = 'calendar';
const SLOTS = 'src/booking/slots.ts';
const PICKER = 'src/booking/SlotPicker.tsx';
export const API = 'src/booking/api.ts';
const PLAN = 'public/floor-plan.png';
const WEEK = 'src/booking/week.ts';

const patchOf = (path: string, hunk: string, body: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ ${hunk} @@\n${body}\n`;

const SLOTS_PATCH = patchOf(
  SLOTS,
  '-7,3 +7,5',
  ` export function freeSlots(day: Day, taken: readonly Slot[]): Slot[] {
-  return slotsOf(day).filter((slot) => !taken.includes(slot));
+  const isTaken = (slot: Slot) => taken.some((one) => overlaps(one, slot));
+
+  return slotsOf(day).filter((slot) => !isTaken(slot));
 }`,
);

/** The branch's own version in a conflict: 20 lines, all of them in its last commit. */
const OWN_WEEK = [
  'export function weekOf(day: Day): Week {',
  '  const monday = startOfWeek(day);',
  '  const days = Array.from({ length: 7 }, (_, offset) => addDays(monday, offset));',
  '',
  '  return { first: days[0], last: days[6], days };',
  '}',
  '',
  'export function nextWeek(week: Week): Week {',
  '  return weekOf(addDays(week.first, 7));',
  '}',
  '',
  'export function previousWeek(week: Week): Week {',
  '  return weekOf(addDays(week.first, -7));',
  '}',
  '',
  'export function isInWeek(week: Week, day: Day): boolean {',
  '  const time = day.getTime();',
  '',
  '  return time >= week.first.getTime() && time <= week.last.getTime();',
  '}',
];

const PATCHES: Readonly<Record<string, string>> = {
  [SLOTS]: SLOTS_PATCH,
  [PICKER]: patchOf(
    PICKER,
    '-18,6 +18,6',
    `   const slots = useFreeSlots(day, roomId);
-  const [chosen, setChosen] = useState<Slot>();
+  const [chosen, setChosen] = useState<Slot | undefined>(initial);
 
   return (
-    <ul className="grid gap-2">
+    <ul className="grid gap-2" aria-label="Wolne godziny">
       {slots.map((slot) => (`,
  ),
  [API]: patchOf(
    API,
    '-1,4 +1,9',
    ` import { get } from '../http';
 
+<<<<<<< HEAD
 export const readSlots = (roomId: string, week: Week) =>
   get(\`/rooms/\${roomId}/slots\`, { from: week.first, to: week.last });
+=======
+export const readSlots = (roomId: string, signal?: AbortSignal) =>
+  get(\`/rooms/\${roomId}/slots\`, { signal });
+>>>>>>> origin/main`,
  ),
  [WEEK]: patchOf(
    WEEK,
    '-1,22 +1,29',
    [
      " import { addDays, startOfWeek } from '../time';",
      ' ',
      '+<<<<<<< HEAD',
      ...OWN_WEEK.map((line) => ` ${line}`),
      '+=======',
      '+export const weekOf = (day: Day): Week => ({',
      '+  first: startOfWeek(day),',
      '+  last: addDays(startOfWeek(day), 6),',
      '+});',
      '+>>>>>>> origin/main',
    ].join('\n'),
  ),
  [PLAN]: `diff --git a/${PLAN} b/${PLAN}\nBinary files a/${PLAN} and b/${PLAN} differ\n`,
};

/** Today, so that the time stands without its day whenever the stories run. */
const today = (hours: number, minutes: number) =>
  new Date(new Date().setHours(hours, minutes, 0, 0)).toISOString();
const READ_AT = today(22, 14);
const NEWER = '2'.repeat(64);

export interface SourceStoryArgs {
  readonly show:
    | 'uncommitted'
    | 'unread'
    | 'conflict'
    | 'long-conflict'
    | 'unmerged'
    | 'binary'
    | 'pull'
    | 'none'
    | 'gone';
  readonly locale: 'en' | 'pl';
  readonly theme?: 'dark' | 'light';
  /** `slots.ts` is written again right after the list was read. */
  readonly written?: boolean;
  /** That many files of 40 new lines, and how many there are once the list is read again. */
  readonly files?: number;
  readonly filesThen?: number;
  /** Reading the list again fails. */
  readonly unreadable?: boolean;
  /** The width of the viewer's pane, in px; the split's own otherwise. */
  readonly paneWidth?: number;
}

function shown({ show }: SourceStoryArgs): { source: ChangesSource; identity: ChangesIdentity } {
  const worktree = { kind: 'worktree', specId: SPEC } as const;
  const conflict = { kind: 'conflict', target: 'main', state: 'markers' } as const;
  const uncommitted = { kind: 'worktree', view: 'uncommitted' } as const;
  switch (show) {
    case 'uncommitted':
    case 'unread':
    case 'none':
      return { source: worktree, identity: uncommitted };
    case 'gone':
      return { source: { ...worktree, paths: ['src/gone.ts'] }, identity: uncommitted };
    case 'unmerged':
      return { source: { ...worktree, paths: [API] }, identity: conflict };
    case 'conflict':
    case 'long-conflict':
    case 'binary':
      return {
        source: {
          kind: 'conflict',
          specId: SPEC,
          head: FAKE_SHA,
          tip: 'c'.repeat(40),
          paths: [show === 'binary' ? PLAN : show === 'long-conflict' ? WEEK : API],
        },
        identity: conflict,
      };
    case 'pull':
      return {
        source: { kind: 'range', specId: SPEC, base: 'b'.repeat(40), head: FAKE_SHA },
        identity: { kind: 'pull-request', reference: '#80' },
      };
  }
}

/** What the Runtime lists and does not open: no `content`, no lines. */
function unreadFiles(): WorktreeChanges['files'] {
  const none = { additions: 0, deletions: 0 };

  return fakeWorktree([
    { path: 'packages/shared/time.ts', ...none },
    { path: 'vendor/calendar-widget/', ...none, status: 'A', object: 'submodule' },
  ]).files.map(({ content: _content, ...file }) => file);
}

const fewFiles = (show: SourceStoryArgs['show']) =>
  fakeWorktree(
    show === 'none'
      ? []
      : show === 'unmerged'
        ? [{ path: API, additions: 6, deletions: 0, unmerged: true }]
        : [
            { path: PICKER, additions: 2, deletions: 2 },
            { path: SLOTS, additions: 3, deletions: 1 },
          ],
    READ_AT,
  );

/** Up to 48 files in `src`; the ones after them in `app`, which the list puts first. */
const manyFiles = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    path: `${index < 48 ? 'src' : 'app'}/f${String(index).padStart(3, '0')}.ts`,
    additions: 40,
    deletions: 0,
  }));

const linesOf = (path: string) =>
  patchOf(
    path,
    '-1,1 +1,41',
    [' //', ...Array.from({ length: 40 }, (_, line) => `+${path} ${String(line)}`)].join('\n'),
  );

function storyApi({ show, files, filesThen, written, unreadable }: SourceStoryArgs) {
  const read = files === undefined ? fewFiles(show) : fakeWorktree(manyFiles(files), READ_AT);
  const listed: WorktreeChanges =
    show === 'unread'
      ? {
          ...read,
          totals: { ...read.totals, files: read.files.length + 2 },
          files: [...read.files, ...unreadFiles()],
        }
      : read;
  const now = written
    ? {
        ...listed,
        readAt: today(22, 16),
        files: listed.files.map((file) =>
          file.path === SLOTS ? { ...file, content: NEWER } : file,
        ),
      }
    : filesThen === undefined
      ? listed
      : fakeWorktree(manyFiles(filesThen), READ_AT);
  const { readAt: _readAt, ...committed } = listed;
  const api = createFakeCommitChangesApi({
    commits: { [FAKE_SHA]: { ...committed, sha: FAKE_SHA, parent: null } },
    answer: (_file, path) => ({ path, state: 'patch', patch: PATCHES[path] ?? '', bytes: 0 }),
    worktree: () => now,
    worktreePatch: (file) => PATCHES[file.path] ?? linesOf(file.path),
    conflictPatch: (path) => PATCHES[path] ?? '',
    delayMs: 100,
  });
  let reads = 0;

  return {
    ...api,
    worktreeManifest: async () => {
      reads += 1;
      if (reads > 1 && unreadable) {
        throw new Error('the checkout cannot be read');
      }

      const answer = await api.worktreeManifest(SPEC);

      return reads > 1 ? answer : listed;
    },
  };
}

function RepositoryPane({ args }: { readonly args: SourceStoryArgs }) {
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const navigation = useSecondaryNavigation();
  const { source, identity } = useMemo(() => shown(args), [args]);
  const title = useChangesTitle(identity);
  const pushed = useRef(false);
  useEffect(() => {
    if (measured && !supportsSplit && !pushed.current) {
      pushed.current = true;
      void navigation.open(changesStack, { source, identity, namedByHost: true });
    }
  }, [measured, supportsSplit, navigation, source, identity]);

  return (
    <AppWorkspace fit="available" split="dynamic" primaryMaxPx={460}>
      <AppWorkspace.Primary
        header={<WorkspaceHeader title={args.locale === 'pl' ? 'Repozytorium' : 'Repository'} />}
      >
        <div className="p-4" />
      </AppWorkspace.Primary>
      <AppWorkspace.Secondary header={<WorkspaceHeaderIdentity headingLevel={2} title={title} />}>
        <div className="h-full" style={{ width: args.paneWidth }}>
          <ChangesViewer namedByHost splitByDefault source={source} identity={identity} />
        </div>
      </AppWorkspace.Secondary>
    </AppWorkspace>
  );
}

export function ChangesSourceFixture(args: SourceStoryArgs) {
  const { show, files, filesThen, written, unreadable, locale } = args;
  const api = useMemo(
    () =>
      storyApi({
        show,
        locale,
        ...(files === undefined ? {} : { files }),
        ...(filesThen === undefined ? {} : { filesThen }),
        ...(written ? { written } : {}),
        ...(unreadable ? { unreadable } : {}),
      }),
    [show, locale, files, filesThen, written, unreadable],
  );

  return (
    <StoryProviders args={args} api={api}>
      <div className="h-dvh">
        <AppShell navigation={<div className="p-4">SpecFlow</div>}>
          <AppWorkspaceProvider>
            <RepositoryPane args={args} />
          </AppWorkspaceProvider>
        </AppShell>
      </div>
    </StoryProviders>
  );
}
