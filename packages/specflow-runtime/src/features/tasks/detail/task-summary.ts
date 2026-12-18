import { summarizeOverview } from '../../specs';

/**
 * Derives a Task's short summary from `task.md` (same plain-text summarization as
 * `overview.md`, stripping front matter and headings including `# <title>`). Returns `null` when
 * `task.md` has no body prose.
 */
export function summarizeTaskDocument(markdown: string | undefined): string | null {
  const fromDoc = markdown ? summarizeOverview(markdown) : '';

  return fromDoc !== '' ? fromDoc : null;
}
