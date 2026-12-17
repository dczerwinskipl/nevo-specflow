import type { Meta, StoryObj } from '@storybook/react-vite';
import { TooltipProvider, useTheme } from '@nevo/ui';
import { useEffect } from 'react';
import { StoryLocalization } from '../../i18n/StoryLocalization';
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
  STATES_SHA,
  STRESS_SHA,
  UNAVAILABLE_SHA,
} from './fixtures.stories-support';
import { HandoffGallery as Gallery } from './HandoffRecord.stories-support';
import { SessionHost, TaskHost } from './hosts.stories-support';
import type { Autopilot } from './viewerState.stories-support';

/*
 * PRESENTATION MOCK ONLY (design validation for docs/ideas/specflow-ui/changes-viewer.md, #418,
 * round 2, the story matrix of §15). The interactive stories start in the REAL Managed Session and
 * Full Task screens with fake services; the entry points and the redesigned hand-off record reach
 * them through `ChangesEntryPreviewProvider`, which the application never provides. Static
 * fixtures, a fake progressive loader, no Runtime read. `step` and the autopilot args start a story
 * at a later step of its flow (the entry pressed, a file chosen, Full width pressed); every step
 * stays interactive. No Chromatic snapshots, no interaction tests.
 */

interface Args {
  readonly host: 'session' | 'task';
  readonly locale: 'en' | 'pl';
  readonly sha: string;
  /** Where the story starts: the conversation (or Task page), or the viewer already opened. */
  readonly step: 'conversation' | 'context' | 'changes' | 'page';
  /** Task host: the entry that opens the viewer. */
  readonly entry?: 'history' | 'now';
  /** Choose this file in Jump to file once the viewer shows. */
  readonly jump?: string;
  /** Open Jump to file (with this search). */
  readonly picker?: boolean;
  readonly search?: string;
  readonly fullWidth?: boolean;
  readonly split?: boolean;
  readonly wrap?: boolean;
  readonly collapseAll?: boolean;
  readonly scroll?: number;
  readonly holdManifest?: boolean;
  readonly holdQueued?: boolean;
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
  const later: Autopilot = {
    ...(args.jump ? { jump: args.jump } : {}),
    ...(args.picker ? { picker: args.search ? { search: args.search } : {} } : {}),
    ...(args.fullWidth ? { fullWidth: true } : {}),
    ...(args.collapseAll ? { collapseAll: true } : {}),
    ...(args.scroll ? { scroll: args.scroll } : {}),
  };
  if (args.step === 'conversation' || args.step === 'page') {
    return later;
  }

  return {
    open:
      args.host === 'task'
        ? (args.entry ?? 'history')
        : args.step === 'context'
          ? 'context'
          : 'session-conversation',
    ...later,
  };
}

function MockStory(args: Args) {
  const seed = {
    prefs: {
      ...(args.split !== undefined ? { split: args.split } : {}),
      ...(args.wrap !== undefined ? { wrapWide: args.wrap, wrapNarrow: args.wrap } : {}),
    },
  };
  const source = {
    ...(args.holdManifest ? { holdManifest: true } : {}),
    ...(args.holdQueued ? { holdQueued: true } : {}),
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
    step: { control: 'select', options: ['conversation', 'context', 'changes', 'page'] },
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
    theme: { control: 'inline-radio', options: ['dark', 'light'] },
  },
  args: { host: 'session', locale: 'pl', sha: PROGRAM_SHA, step: 'changes' },
} satisfies Meta<typeof MockStory>;
export default meta;
type Story = StoryObj<typeof meta>;

const SERVICE_A = 'examples/ExampleApp/NEvo.ExampleApp.ServiceA.Api/Program.cs';

/**
 * 1. Managed Session: the hand-off record → Pokaż zmiany → the tab "Zmiany · Implementation 2",
 * opened wide: identity, toolbar, three cards expanded, records closed. `scroll` shows the sticky
 * toolbar and file header; `step: 'context'` opens the same tab from Context's Changes row.
 */
export const SessionOpensChanges: Story = {
  args: { locale: 'pl', step: 'changes' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 1, the hand-off record in the conversation before it is pressed. */
export const SessionConversation: Story = {
  args: { locale: 'pl', step: 'conversation' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 2. Full width: the conversation hidden, Split view offered and on. */
export const SessionFullWidth: Story = {
  args: { locale: 'en', step: 'changes', fullWidth: true, split: true },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 3. Phone: conversation → viewer pushed (budget of §4.5) → Jump to file sheet → Wrap lines. */
export const SessionPhone: Story = {
  args: { locale: 'pl', step: 'changes' },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 3, the Jump to file sheet. */
export const SessionPhonePicker: Story = {
  args: { locale: 'pl', step: 'changes', picker: true },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 3, a file chosen with Wrap lines on. */
export const SessionPhoneWrap: Story = {
  args: { locale: 'pl', step: 'changes', jump: SERVICE_A, wrap: true },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 4. Full Task: Task history → Pokaż zmiany pushes the viewer, opened wide; Back returns. */
export const TaskHistoryOpensChanges: Story = {
  args: { host: 'task', locale: 'pl', step: 'changes', entry: 'history' },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};

/** 4, Full width on the Task page. */
export const TaskHistoryFullWidth: Story = {
  args: { host: 'task', locale: 'pl', step: 'changes', entry: 'history', fullWidth: true },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};

/** 5. Phone: Task page → history → View changes → viewer → Collapse all. */
export const TaskPhone: Story = {
  args: { host: 'task', locale: 'en', step: 'changes', entry: 'history', collapseAll: true },
  globals: { ...NARROW_VIEWPORT, theme: 'light' },
};

/** 6. 140 files: all collapsed but the first; Jump to file searched for "Program". */
export const LargeCommit: Story = {
  args: { locale: 'en', step: 'changes', sha: LARGE_SHA, picker: true, search: 'Program' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 6, the second Program.cs chosen: expanded, scrolled under the toolbar, loaded first. */
export const LargeCommitJumped: Story = {
  args: {
    locale: 'en',
    step: 'changes',
    sha: LARGE_SHA,
    jump: 'src/Modules/Orders/NEvo.Orders.Api/Program.cs',
  },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 6, a search without a match. */
export const LargeCommitNoMatch: Story = {
  args: { locale: 'en', step: 'changes', sha: LARGE_SHA, picker: true, search: 'Program.fs' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 7. Phone: the picker as a bottom sheet, search not focused. */
export const LargeCommitPhone: Story = {
  args: { locale: 'en', step: 'changes', sha: LARGE_SHA, picker: true },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 8. Every file state of §9.2 as a card. */
export const FileStates: Story = {
  args: { locale: 'en', step: 'changes', sha: STATES_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};

/** 9. The manifest loading (held): title and sha real, counts and card headers skeletons. */
export const Loading: Story = {
  args: { locale: 'en', step: 'changes', holdManifest: true },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/**
 * 9, the patches held (only explicit requests answer): cards with skeletons at their estimated
 * heights; a jump to the third file during the held loading is served first.
 */
export const LoadingPatches: Story = {
  args: {
    locale: 'en',
    step: 'changes',
    sha: LARGE_SHA,
    holdQueued: true,
    jump: 'src/Modules/Identity/NEvo.Identity.Api/Program.cs',
  },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/** 10. Commit states. */
export const CommitNotFound: Story = {
  args: { locale: 'pl', step: 'changes', sha: NOT_FOUND_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};
export const CommitUnavailable: Story = {
  args: { locale: 'pl', step: 'changes', sha: UNAVAILABLE_SHA },
  globals: { ...WIDE_VIEWPORT, theme: 'light' },
};
export const CommitDenied: Story = {
  args: { locale: 'pl', step: 'changes', sha: DENIED_SHA },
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

/** 11. Phone stress: eight-folder paths, a 120-character title, work in progress, wrap off. */
export const PhoneStress: Story = {
  args: { locale: 'pl', step: 'changes', sha: STRESS_SHA, wrap: false },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 11, Wrap lines on: the 20 000-character line wraps without breaking the gutter. */
export const PhoneStressWrap: Story = {
  args: {
    locale: 'pl',
    step: 'changes',
    sha: STRESS_SHA,
    wrap: true,
    jump: 'dist/notification-gateway/bundle.min.js',
  },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};

/** 14. O1 preview: Now's Last completed View changes → the viewer replaces the Secondary. */
export const LastCompletedOpensChanges: Story = {
  args: { host: 'task', locale: 'en', step: 'changes', entry: 'now' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

/* ------------------------------------------------------------------------------------------------
 * 12, 13. The hand-off record's gallery: every state of §11.3 and every commit variant of §11.2.
 * ---------------------------------------------------------------------------------------------- */

function GalleryStory({ locale, theme }: { locale: 'en' | 'pl'; theme?: 'dark' | 'light' }) {
  return (
    <StoryLocalization locale={locale}>
      <TooltipProvider>
        <ThemeOverride theme={theme} />
        <Gallery />
      </TooltipProvider>
    </StoryLocalization>
  );
}

export const HandoffGallery: StoryObj<typeof GalleryStory> = {
  render: (args) => <GalleryStory {...args} />,
  args: { locale: 'en' },
  globals: { ...WIDE_VIEWPORT, theme: 'dark' },
};

export const HandoffGalleryPhone: StoryObj<typeof GalleryStory> = {
  render: (args) => <GalleryStory {...args} />,
  args: { locale: 'pl' },
  globals: { ...NARROW_VIEWPORT, theme: 'dark' },
};
