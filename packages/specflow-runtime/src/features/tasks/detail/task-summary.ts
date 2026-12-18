import { summarizeOverview } from '../../specs';

/**
 * Derives a Task's short summary from `task.md` (same plain-text summarization as
 * `overview.md`, stripping front matter and headings including `# <title>`). Falls back to
 * a legacy `task.yaml` `summary` when `task.md` has no body prose yet.
 */
export function summarizeTaskDocument(
  markdown: string | undefined,
  legacySummary: string | undefined,
): string | null {
  const fromDoc = markdown ? summarizeOverview(markdown) : '';
  if (fromDoc !== '') {
    return fromDoc;
  }

  return legacySummary ?? null;
}
