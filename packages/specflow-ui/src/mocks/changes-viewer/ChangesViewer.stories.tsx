import type { Meta, StoryObj } from '@storybook/react-vite';
import { useTheme } from '@nevo/ui';
import { useEffect } from 'react';
import {
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from '../../features/sessions/managed/managedSession.storyHelpers.stories-support';
import {
  DENIED_SHA,
  EMPTY_SHA,
  LARGE_SHA,
  NOT_FOUND_SHA,
  PROGRAM_SHA,
  RECORDS_SHA,
  STATE_FILES,
  STATES_SHA,
  STRESS_SHA,
  UNAVAILABLE_SHA,
  type StateFile,
} from './fixtures.stories-support';
import { SessionHost, TaskHost } from './hosts.stories-support';
import type { Autopilot } from './viewerState.stories-support';

/*
 * PRESENTATION MOCK ONLY (design validation for docs/ideas/specflow-ui/changes-viewer.md, #418,
 * section 13). The interactive stories start in the REAL Managed Session and Full Task screens with
 * fake services; the entry points reach them through `ChangesEntryPreviewProvider`, which the
 * application never provides. Static fixtures, no Runtime read. `step` starts a story at a later
 * step of its flow (the entry already pressed, a file already open); every step stays interactive.
 * No Chromatic snapshots, no interaction tests.
 */

const PROGRAM = {
  identity: 'examples/ExampleApp/NEvo.ExampleApp.Identity.Api/Program.cs',
  serviceA: 'examples/ExampleApp/NEvo.ExampleApp.ServiceA.Api/Program.cs',
};

type SessionStep = 'conversation' | 'context' | 'changes' | 'file';
type TaskStep = 'page' | 'changes' | 'file';

interface Args {
  readonly host: 'session' | 'task';
  readonly locale: 'en' | 'pl';
  readonly sha: string;
  readonly step: SessionStep | TaskStep;
  /** Task host: the entry that opens the viewer. */
  readonly entry?: 'history' | 'now';
  readonly file?: string;
  readonly split?: boolean;
  readonly treeHidden?: boolean;
  readonly wrap?: boolean;
  readonly filter?: string;
  readonly holdManifest?: boolean;
  readonly holdFiles?: boolean;
  /**
   * Overrides the story's toolbar theme once rendered: lets a screenshot run show a story in the
   * other theme (a story's own `globals.theme` wins over the URL).
   */
  readonly theme?: 'dark' | 'light';
}

function ThemeOverride({ theme }: { readonly theme: 'dark' | 'light' | undefined }) {
  const { setPreference } = useTheme();
  useEffect(() => {
    if (theme) {
      setPreference(theme);
    }
  }, [setPreference, theme]);

  return null;
}

function autopilotOf(args: Args): Autopilot {
  if (args.step === 'conversation' || args.step === 'page') {
    return {};
  }

  const open =
    args.host === 'task'
      ? (args.entry ?? 'history')
      : args.step === 'context'
        ? 'context'
        : 'session-conversation';

  return {
    open,
    ...(args.step === 'file' || args.file ? { file: args.file ?? PROGRAM.serviceA } : {}),
  };
}

function MockStory(args: Args) {
  const seed = {
    prefs: {
      split: args.split ?? false,
      treeHidden: args.treeHidden ?? false,
      wrap: args.wrap ?? false,
    },
    ...(args.filter ? { tabs: { [args.sha]: { filter: args.filter } } } : {}),
  };
  const source = {
    ...(args.holdManifest ? { holdManifest: true } : {}),
    ...(args.holdFiles ? { holdFiles: true } : {}),
  };
  const key = JSON.stringify({ ...args, theme: undefined });

  const host =
    args.host === 'task' ? (
      <TaskHost
        key={key}
        locale={args.locale}
        autopilot={autopilotOf(args)}
        seed={seed}
        source={source}
      />
    ) : (
      <SessionHost
        key={key}
        locale={args.locale}
        sha={args.sha}
        autopilot={autopilotOf(args)}
        seed={seed}
        source={source}
      />
    );

  return (
    <>
      <ThemeOverride theme={args.theme} />
      {host}
    </>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Changes viewer (mock)',
  component: MockStory,
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true }, a11y: { test: 'off' } },
  argTypes: {
    host: { control: 'inline-radio', options: ['session', 'task'] },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    step: {
      control: 'select',
      options: ['conversation', 'context', 'changes', 'file', 'page'],
    },
    entry: { control: 'inline-radio', options: ['history', 'now'] },
    sha: {
      control: 'select',
      options: [
        PROGRAM_SHA,
        LARGE_SHA,
        STATES_SHA,
        STRESS_SHA,
        RECORDS_SHA,
        EMPTY_SHA,
        NOT_FOUND_SHA,
        UNAVAILABLE_SHA,
        DENIED_SHA,
      ],
    },
    file: { control: 'text' },
    theme: { control: 'inline-radio', options: ['dark', 'light'] },
  },
  args: { host: 'session', locale: 'pl', sha: PROGRAM_SHA, step: 'changes' },
} satisfies Meta<typeof MockStory>;
export default meta;
type Story = StoryObj<typeof meta>;

/**
 * 1. Managed Session, Pokaż zmiany in the hand-off record: the tab "Zmiany · 37ca67b" at 50/50,
 * tree and unified diff, the first file selected. `step: 'file'` picks the second Program.cs;
 * Context's Changes row activates the same tab (no duplicate).
 */
export const SessionOpensChanges: Story = {
  args: { locale: 'pl', step: 'changes' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 1, the second Program.cs picked in the tree. */
export const SessionSecondFile: Story = {
  args: { locale: 'pl', step: 'file', file: PROGRAM.serviceA },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/**
 * 2. The tab with the splitter at its maximum and the tree hidden: Split. With the tree shown again
 * (`treeHidden: false`), Split is held back with its reason.
 */
export const SessionSplitWide: Story = {
  args: { locale: 'en', step: 'file', file: PROGRAM.serviceA, split: true, treeHidden: true },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};

/** 3. Phone: conversation → Pokaż zmiany → tree → file (Next file, Back to the tree, Back). */
export const SessionPhone: Story = {
  args: { locale: 'pl', step: 'changes' },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 3, the file screen. */
export const SessionPhoneFile: Story = {
  args: { locale: 'pl', step: 'file', file: PROGRAM.serviceA },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/**
 * 4. Full Task with Task history open: Pokaż zmiany on "Zacommitowane · 3f9a1c7" pushes the viewer
 * onto the history; Back returns to the history. (`step: 'page'` starts on the Task page.)
 */
export const TaskHistoryOpensChanges: Story = {
  args: { host: 'task', locale: 'pl', step: 'changes', entry: 'history' },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};

/** 5. Phone: Task page → history → View changes → tree → file. */
export const TaskPhone: Story = {
  args: { host: 'task', locale: 'en', step: 'file', entry: 'history', file: 'src/auth/refresh.ts' },
  globals: { ...NARROW_VIEWPORT, theme: 'light' },
};

/** 6. O1 preview: Now's Last hand-off commit line → the viewer replaces the Secondary. */
export const LastHandoffOpensChanges: Story = {
  args: { host: 'task', locale: 'en', step: 'changes', entry: 'now' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/**
 * 7. The viewer in a narrow Secondary (drag the divider to 480 px): one column, the pushed file
 * screen with the detail header row; widening shows two columns with the file selected.
 */
export const NarrowPane: Story = {
  args: { locale: 'en', step: 'changes' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 8. 140 files: collapsed folders, exact counts; filter "Program" leaves three rows. */
export const LargeCommit: Story = {
  args: { locale: 'en', step: 'changes', sha: LARGE_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 8, filtered to "Program". */
export const LargeCommitFiltered: Story = {
  args: { locale: 'en', step: 'changes', sha: LARGE_SHA, filter: 'Program' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 8, a filter without a match. */
export const LargeCommitNoMatch: Story = {
  args: { locale: 'en', step: 'changes', sha: LARGE_SHA, filter: 'Program.fs' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

const stateFileStory = (file: StateFile): Story => ({
  args: { locale: 'en', step: 'file', sha: STATES_SHA, file: STATE_FILES[file] },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
});

/** 9. One commit, every file state; the `file` control (or the tree) selects one. */
export const FileStates: Story = {
  ...stateFileStory('renamed'),
  argTypes: {
    file: { control: 'select', options: Object.values(STATE_FILES) },
  },
};
export const FileStatesBinary: Story = stateFileStory('binary');
export const FileStatesModeOnly: Story = stateFileStory('mode');
export const FileStatesAdded: Story = stateFileStory('added');
export const FileStatesDeleted: Story = stateFileStory('deleted');
export const FileStatesLarge: Story = stateFileStory('large');
export const FileStatesError: Story = stateFileStory('error');
export const FileStatesSubmodule: Story = stateFileStory('submodule');

/** 10. The manifest loading (held): title line real, meta, tree and diff skeletons. */
export const Loading: Story = {
  args: { locale: 'en', step: 'changes', holdManifest: true },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 10, the manifest read and the file diff loading (held). */
export const LoadingFile: Story = {
  args: { locale: 'en', step: 'changes', holdFiles: true },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 11. The commit is not in the repository (no Retry). */
export const CommitUnreadable: Story = {
  args: { locale: 'pl', step: 'changes', sha: NOT_FOUND_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};
export const CommitUnavailable: Story = {
  args: { locale: 'pl', step: 'changes', sha: UNAVAILABLE_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};
export const CommitEmpty: Story = {
  args: { locale: 'pl', step: 'changes', sha: EMPTY_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};
export const CommitOnlyRecords: Story = {
  args: { locale: 'pl', step: 'changes', sha: RECORDS_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};

/** 12. Phone stress: long paths, a 120-character title, work in progress, Wrap lines on. */
export const PhoneStress: Story = {
  args: { locale: 'pl', step: 'changes', sha: STRESS_SHA },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 12, the deep file with Wrap lines on. */
export const PhoneStressFile: Story = {
  args: {
    locale: 'pl',
    step: 'file',
    sha: STRESS_SHA,
    wrap: true,
    file: 'enterprise-integration-platform-services/customer-facing-notification-gateways-v2/asynchronous-message-processing-pipeline/transactional-outbox-and-inbox-adapters/distributed-tracing-and-telemetry-hooks/configuration-and-feature-flag-providers/cross-cutting-resilience-policies-shared/generated-client-contracts-for-partners/MessagingPipelineConfiguration.cs',
  },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 12, the 20 000-character minified line, unwrapped: it scrolls, the gutter stays. */
export const PhoneStressMinified: Story = {
  args: {
    locale: 'pl',
    step: 'file',
    sha: STRESS_SHA,
    file: 'dist/notification-gateway/bundle.min.js',
  },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};
