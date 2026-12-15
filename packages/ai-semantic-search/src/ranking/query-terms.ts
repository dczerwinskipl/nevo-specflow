// Lexical query-term filtering for natural-language questions (EN + PL).
//
// Distinguishes two layers:
// 1. Recognizable question frames ("how do i ...", "can i ...", "jak moge ...") and possessive
//    emphasis bigrams ("my own ...", "your own ..."), so domain/config terms like "own" or "can"
//    are only removed when they appear as conversational framing, never in queries like
//    "own vs any session policy" or "can execute task".
// 2. Conservative pure function words (articles, pure prepositions, copulas, personal pronouns,
//    pure conjunctions) in multi-word queries. Negations ("not", "no", "without", "nie", "bez")
//    and technical contrast words ("own", "custom", "default", "any", "can", "must", "should",
//    "need", "want") are never unconditionally removed.
//
// Single-word queries are returned unchanged, and if filtering would remove every token, the
// original tokens are preserved.

/**
 * Leading natural-language question frames (normalized tokens, longest first within a lead word).
 * Only stripped from the start of a multi-word query.
 */
const QUESTION_FRAMES: readonly (readonly string[])[] = [
  // English — 3-token frames
  ['how', 'do', 'i'],
  ['how', 'do', 'we'],
  ['how', 'do', 'you'],
  ['how', 'can', 'i'],
  ['how', 'can', 'we'],
  ['how', 'can', 'you'],
  ['how', 'should', 'i'],
  ['how', 'should', 'we'],
  ['how', 'would', 'i'],
  ['where', 'do', 'i'],
  ['where', 'do', 'we'],
  ['where', 'can', 'i'],
  ['where', 'can', 'we'],
  ['when', 'do', 'i'],
  ['when', 'should', 'i'],
  ['when', 'should', 'we'],
  ['why', 'do', 'i'],
  ['why', 'do', 'we'],
  ['what', 'do', 'i'],
  ['what', 'should', 'i'],
  // English — 2-token frames
  ['how', 'to'],
  ['how', 'does'],
  ['how', 'did'],
  ['how', 'is'],
  ['how', 'are'],
  ['how', 'should'],
  ['where', 'is'],
  ['where', 'are'],
  ['where', 'does'],
  ['what', 'is'],
  ['what', 'are'],
  ['what', 'does'],
  ['what', 'must'],
  ['which', 'is'],
  ['which', 'are'],
  ['when', 'is'],
  ['when', 'are'],
  ['when', 'does'],
  ['why', 'is'],
  ['why', 'are'],
  ['why', 'does'],
  ['can', 'i'],
  ['can', 'we'],
  ['can', 'you'],
  ['should', 'i'],
  ['should', 'we'],
  // Polish — 3-token frames
  ['co', 'to', 'jest'],
  ['jak', 'ja', 'moge'],
  // Polish — 2-token frames
  ['jak', 'moge'],
  ['jak', 'mozna'],
  ['jak', 'powinienem'],
  ['jak', 'powinnam'],
  ['jak', 'powinnismy'],
  ['jak', 'dziala'],
  ['jak', 'dzialaja'],
  ['gdzie', 'jest'],
  ['gdzie', 'sa'],
  ['gdzie', 'znajde'],
  ['kto', 'jest'],
  ['czy', 'moge'],
  ['czy', 'mozna'],
  ['czy', 'jest'],
  ['czy', 'sa'],
];

/**
 * Possessive emphasis bigrams ("my own handler" → "handler") where the second word is
 * conversational framing rather than a standalone domain/config value ("own vs any policy").
 */
const POSSESSIVE_EMPHASIS_BIGRAMS: readonly (readonly [string, string])[] = [
  ['my', 'own'],
  ['your', 'own'],
  ['our', 'own'],
  ['their', 'own'],
  ['moj', 'wlasny'],
  ['moja', 'wlasna'],
  ['moje', 'wlasne'],
  ['swoj', 'wlasny'],
  ['swoja', 'wlasna'],
  ['swoje', 'wlasne'],
];

/**
 * Pure function words (articles, copulas, personal pronouns, pure prepositions, pure conjunctions
 * and standalone interrogatives) after `tokenize` normalization. Excludes negations and
 * domain-significant modifiers.
 */
const FUNCTION_WORDS: ReadonlySet<string> = new Set([
  // English
  'a',
  'an',
  'the',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'do',
  'does',
  'did',
  'have',
  'has',
  'had',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'by',
  'from',
  'as',
  'into',
  'about',
  'that',
  'this',
  'these',
  'those',
  'it',
  'its',
  'i',
  'me',
  'my',
  'we',
  'us',
  'our',
  'you',
  'your',
  'they',
  'them',
  'their',
  'he',
  'she',
  'and',
  'or',
  'but',
  'if',
  'so',
  'than',
  'then',
  'how',
  'what',
  'where',
  'when',
  'which',
  'who',
  'why',
  // Polish (already NFKD + folded)
  'w',
  'z',
  'na',
  'od',
  'po',
  'za',
  'ze',
  'we',
  'dla',
  'sie',
  'jest',
  'sa',
  'byc',
  'byl',
  'byla',
  'bylo',
  'byly',
  'tego',
  'tej',
  'tych',
  'tym',
  'jak',
  'czy',
  'co',
  'kto',
  'gdzie',
  'kiedy',
  'dlaczego',
  'ktory',
  'ktora',
  'ktore',
  'ktorych',
  'jaki',
  'jaka',
  'jakie',
  'jakich',
  'oraz',
  'lub',
  'albo',
  'ale',
  'aby',
  'zeby',
  'iz',
  'moj',
  'moja',
  'moje',
  'swoj',
  'swoja',
  'swoje',
  'oni',
  'miedzy',
  'przez',
  'przy',
  'przed',
  'nad',
  'o',
]);

/**
 * Strips leading question frames, possessive emphasis bigrams and pure function words from a
 * tokenized lexical query. Never alters single-token queries and falls back to the original tokens
 * if filtering would leave nothing.
 */
export function filterLexicalQueryTerms(tokens: readonly string[]): string[] {
  if (tokens.length <= 1) {
    return [...tokens];
  }

  let start = 0;
  for (const frame of QUESTION_FRAMES) {
    if (
      tokens.length - start > frame.length &&
      frame.every((word, index) => tokens[start + index] === word)
    ) {
      start += frame.length;
      break;
    }
  }

  const remaining = tokens.slice(start);
  const withoutBigrams: string[] = [];
  for (let index = 0; index < remaining.length; index += 1) {
    const current = remaining[index]!;
    const next = remaining[index + 1];
    if (
      next !== undefined &&
      POSSESSIVE_EMPHASIS_BIGRAMS.some(([first, second]) => first === current && second === next)
    ) {
      index += 1;
      continue;
    }

    withoutBigrams.push(current);
  }

  const filtered = withoutBigrams.filter((token) => !FUNCTION_WORDS.has(token));

  return filtered.length > 0 ? filtered : [...tokens];
}
