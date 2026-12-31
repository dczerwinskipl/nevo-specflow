import {
  BookMarked,
  BookOpen,
  Bot,
  Boxes,
  CircleDot,
  ClipboardCheck,
  ClipboardList,
  Container,
  Diff,
  FileSearch,
  FileText,
  FilePenLine,
  Files,
  FileDiff,
  FolderGit,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  Glasses,
  History,
  Home,
  Infinity as InfinityLoop,
  Laptop,
  Library,
  ListChecks,
  ListOrdered,
  Lightbulb,
  LocateFixed,
  MessageSquare,
  MessageSquarePlus,
  MessagesSquare,
  Network,
  NotebookText,
  Package,
  PanelsTopLeft,
  Paperclip,
  Scale,
  ScanEye,
  ScrollText,
  Server,
  Signpost,
  StickyNote,
  Telescope,
  UserCheck,
  UserPen,
  UserRound,
  UserX,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

/*
 * The product icon dictionary (interaction-model.md "Product icons"): one glyph per product
 * concept, used for nothing else. Features name the concept (`productIcons.task.item`), never the
 * glyph: ESLint (`specflow-icons/no-direct-product-icon`) refuses these glyphs from `lucide-react`
 * and their `Icon` registry names anywhere else in production code, so a glyph cannot drift into a
 * second meaning. The glyph names are listed for that rule in `productGlyphs.json`; a test keeps
 * both in step.
 *
 * The four items have a related pair: `item` on item rows, item page headers and the trail's item;
 * `collection` on the navigation and on section and list headers. State icons (done, running,
 * waiting, on hold, attention, failed, cancelled) are a separate set and never replace these.
 */

/** A product item's pair of related glyphs. */
export interface ProductItemIcons {
  /** One item: its rows, its page header and the trail's item. */
  readonly item: LucideIcon;
  /** Many: the navigation and section or list headers. */
  readonly collection: LucideIcon;
}

export const productIcons = {
  specification: { item: BookOpen, collection: Library },
  task: { item: ClipboardCheck, collection: ClipboardList },
  session: { item: MessageSquare, collection: MessagesSquare },
  /** A file of a Specification or Task without a type icon (a typed one shows its type's). */
  document: { item: FileText, collection: Files },
  /** An agent note (an observation an agent recorded): the Notes area and a note's details. */
  note: { item: StickyNote, collection: NotebookText },
  /** An agent note of kind issue: a problem the agent saw. */
  noteIssue: CircleDot,
  /** An agent note of kind idea: an improvement the agent suggests. */
  noteIdea: Lightbulb,
  /**
   * A decision request (#328 S2): an agent note only the owner can decide, who chooses the way on.
   * Its marker next to the note's kind, on its Needs you row and on its list row.
   */
  decisionRequest: Signpost,
  /** The action that starts a conversation ("New session", "Create with AI"). */
  startConversation: MessageSquarePlus,
  /** The repository's documentation (the reader). */
  documentation: BookMarked,
  /** Explicit Draft author declaration; never active editing or unsaved content. */
  documentDraft: FilePenLine,
  /** A step of the workflow (Design, Implement, Review...), and nothing else. */
  workflowStep: Workflow,
  /** An agent before a provider is chosen, and an unknown provider (a known one shows its mark). */
  agent: Bot,
  /** What an agent is given to read (a Task's Context, a Session's Context). */
  context: Paperclip,
  /** A Task this Task waits for. */
  dependency: Network,
  /** A Git commit, and the action that makes one (Commit). */
  commit: GitCommitHorizontal,
  /** Uncommitted or compared workspace changes. */
  changes: GitCompare,
  /**
   * A Specification's checkout: the Repository section and page, and its branch (owner review
   * 2026-12-01: one concept, so one glyph).
   */
  repository: GitBranch,
  /** The Repository of the whole project: the integration branch, pull requests and all branches. */
  projectRepository: FolderGit,
  /** The checks of a pull request: the CI/CD page. */
  ci: InfinityLoop,
  /** The files of a checkout that are not committed yet (the Repository block's count). */
  uncommittedFiles: FileDiff,
  /** Activity, Work and attempt history (the clock is the Waiting state). */
  history: History,
  /**
   * Now: where the work stands at this moment, the Overview's and Task page's Now section (owner
   * review 2026-12-01; all-pairs check: no pair above 0.38 at 16 or 20 px).
   */
  now: LocateFixed,
  /** A Specification's Overview area. */
  overview: Home,
  /** Something an agent did with a tool. */
  toolAction: Wrench,
  /** A file an agent read (a Work row): not a Document, which is a file of a Specification or Task. */
  fileRead: Glasses,
  /** The files an attempt changed in the repository (its changes list), whatever they are. */
  changedFiles: Diff,
  /** A step's result waits for the owner's review (an attention reason; the Eye is a preview). */
  review: ScanEye,
  /** The findings of a review: problems to solve or to decide, each one until it is closed. */
  findings: ListChecks,
  /** The agent's standing instructions. */
  instructions: ScrollText,
  /** Files an agent produced. */
  artifacts: Package,
  /** Where a Session runs. */
  environment: Container,
  /** The owner confirmed an agent's result ("Confirmed by you"). */
  ownerConfirmed: UserCheck,
  /** The owner rejected an agent's result ("Rejected by you"). */
  ownerRejected: UserX,
  /** A person works on an attempt themself ("You're working on it"). */
  ownerWorking: UserRound,
  /**
   * Which file sets a value of Settings (owner review 2026-12-25): the local one on the computer
   * SpecFlow runs on, or the project's in the repository. SpecFlow's own default has the Nevo mark.
   */
  settingLevel: { local: Laptop, project: FolderGit2 },
} as const satisfies Record<
  string,
  LucideIcon | ProductItemIcons | { readonly local: LucideIcon; readonly project: LucideIcon }
>;

/**
 * The glyphs document types may declare (`packages/specflow-engine/definitions/document-type/*.yaml`
 * `icon:`), by the name a definition uses. They belong to the dictionary: a typed document shows its
 * type's glyph in place of the Document glyph, and no other concept uses them.
 */
export const documentTypeIcons = {
  telescope: Telescope,
  boxes: Boxes,
  server: Server,
  'list-ordered': ListOrdered,
  scale: Scale,
  'file-search': FileSearch,
  'user-pen': UserPen,
  'panels-top-left': PanelsTopLeft,
} as const satisfies Record<string, LucideIcon>;

export type DocumentTypeIconName = keyof typeof documentTypeIcons;

/** The glyph a document type declares; `undefined` for a missing or unknown name (never a failure). */
export function documentTypeIcon(name: string | undefined): LucideIcon | undefined {
  return name !== undefined && Object.prototype.hasOwnProperty.call(documentTypeIcons, name)
    ? documentTypeIcons[name as DocumentTypeIconName]
    : undefined;
}
