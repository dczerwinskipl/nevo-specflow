import { highlighter } from '@git-diff-view/lowlight';

/** Names highlight.js does not know as an extension or a file name, by what they hold. */
const ALIASES: Readonly<Record<string, string>> = {
  csproj: 'xml',
  fsproj: 'xml',
  vbproj: 'xml',
  props: 'xml',
  targets: 'xml',
  resx: 'xml',
  config: 'xml',
  jsonc: 'json',
  json5: 'json',
  mdx: 'markdown',
  mts: 'typescript',
  cts: 'typescript',
  dockerfile: 'dockerfile',
  makefile: 'makefile',
};

/**
 * The highlighting language of a file by its name: its extension (or the whole name, for
 * `Dockerfile`, `Makefile`) when the highlighter knows it, else plain text. Never guessed from the
 * content: automatic detection reads the whole patch with every grammar.
 */
export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  const candidate = dot > 0 ? name.slice(dot + 1) : name;
  const language = ALIASES[candidate] ?? candidate;

  return language.length > 0 && highlighter.hasRegisteredCurrentLang(language)
    ? language
    : 'plaintext';
}
