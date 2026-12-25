import { documentOutline } from '../specs/documents/sections';
import { withoutGeneratedMarker } from './render';

/** One chapter of a skill that no definition describes. */
export interface SkillSection {
  /** The heading as it is written, Markdown included; absent for the text before the first one. */
  readonly title?: string;
  /** The text under the heading, without it; empty when another chapter follows at once. */
  readonly text: string;
}

const CHAPTER_HEADING = /^ {0,3}#{1,2}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/u;

/**
 * The chapters of a skill, one per heading of the first two levels, in the order of the file.
 * Deeper headings stay in the text; the YAML header and the mark of a build are left out.
 */
export function skillSections(skill: string): SkillSection[] {
  const content = withoutGeneratedMarker(skill);
  const lines = content.split(/\r\n?|\n/u);
  const outline = documentOutline(content);
  const starts = outline
    .map(({ startLine }) => startLine - 1)
    .filter((line, index) => index === 0 || CHAPTER_HEADING.test(lines[line]!));

  return starts.map((start, index) => {
    const heading = CHAPTER_HEADING.exec(lines[start]!);
    const title = heading?.[1];

    return {
      ...(title ? { title } : {}),
      text: lines
        .slice(heading ? start + 1 : start, starts[index + 1])
        .join('\n')
        .trim(),
    };
  });
}
