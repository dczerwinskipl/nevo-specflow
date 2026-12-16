import type { Extension } from '@codemirror/state';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';

/** What the text is: it decides only the syntax colouring, never the surface or the gutter. */
export type CodeLanguage = 'markdown' | 'json' | 'yaml' | 'xml' | 'code' | 'plain';

/** Markdown structure on DS tokens: headings/links in the link hue, code on a selected tint. */
const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--color-content-link)', fontWeight: '600' },
  { tag: tags.list, color: 'var(--color-content-link-hover)' },
  {
    tag: tags.monospace,
    color: 'color-mix(in srgb, var(--color-content-link) 65%, var(--color-content-primary))',
    backgroundColor: 'var(--color-surface-selected)',
  },
  { tag: tags.processingInstruction, color: 'var(--color-content-muted)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--color-content-link)', textDecoration: 'underline' },
]);

/**
 * JSON on the same DS tokens, three hues at most so a dense payload stays calm: keys take the link
 * hue Markdown uses for structure, string values the success hue, the literal constants (numbers,
 * `true`/`false`, `null`) the attention hue, and the punctuation recedes to muted. Every one of
 * these tokens meets the DS text-contrast checks on the darkest surface (`contrast.test.ts`).
 */
const jsonHighlight = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--color-content-link)' },
  { tag: tags.string, color: 'var(--color-status-success)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--color-status-attention)' },
  {
    tag: [tags.separator, tags.brace, tags.squareBracket],
    color: 'var(--color-content-muted)',
  },
]);

const CODE_KEYWORDS = new Set([
  'abstract',
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'def',
  'default',
  'do',
  'elif',
  'else',
  'enum',
  'export',
  'extends',
  'finally',
  'fn',
  'for',
  'from',
  'func',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'interface',
  'internal',
  'let',
  'match',
  'namespace',
  'new',
  'override',
  'package',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'static',
  'struct',
  'switch',
  'throw',
  'try',
  'type',
  'typeof',
  'using',
  'var',
  'void',
  'while',
]);

const CODE_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'None', 'True', 'False']);

const genericCodeStream = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) {
      return null;
    }

    if (stream.match('//') || stream.match('#')) {
      stream.skipToEnd();

      return 'comment';
    }

    if (stream.match('/*')) {
      while (!stream.eol() && !stream.match('*/')) {
        stream.next();
      }

      return 'comment';
    }

    if (
      stream.match(/^"(?:[^"\\]|\\.)*"/) ||
      stream.match(/^'(?:[^'\\]|\\.)*'/) ||
      stream.match(/^`(?:[^`\\]|\\.)*`/)
    ) {
      return 'string';
    }

    if (stream.match(/^-?\d+(?:\.\d+)?/)) {
      return 'number';
    }

    if (stream.match(/^[a-zA-Z_$][\w$]*/)) {
      const word = stream.current();
      if (CODE_KEYWORDS.has(word)) {
        return 'keyword';
      }

      if (CODE_LITERALS.has(word)) {
        return 'atom';
      }

      return null;
    }

    stream.next();

    return null;
  },
});

const yamlStream = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) {
      return null;
    }

    if (stream.match('#')) {
      stream.skipToEnd();

      return 'comment';
    }

    if (stream.match(/^"(?:[^"\\]|\\.)*"/) || stream.match(/^'(?:[^'\\]|\\.)*'/)) {
      return 'string';
    }

    if (stream.match(/^[a-zA-Z0-9_.-]+(?=\s*:)/)) {
      return 'propertyName';
    }

    if (stream.match(/^(?:true|false|null|~)\b/) || stream.match(/^-?\d+(?:\.\d+)?\b/)) {
      return 'number';
    }

    stream.next();

    return null;
  },
});

const xmlStream = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) {
      return null;
    }

    if (stream.match('<!--')) {
      while (!stream.eol() && !stream.match(/^--!?>/)) {
        stream.next();
      }

      return 'comment';
    }

    if (stream.match(/^<\/?[a-zA-Z0-9:_-]+/) || stream.match(/^\/?>/)) {
      return 'tagName';
    }

    if (stream.match(/^[a-zA-Z0-9:_-]+(?=\s*=)/)) {
      return 'attributeName';
    }

    if (stream.match(/^"(?:[^"\\]|\\.)*"/) || stream.match(/^'(?:[^'\\]|\\.)*'/)) {
      return 'string';
    }

    stream.next();

    return null;
  },
});

const codeHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.tagName], color: 'var(--color-content-link)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--color-content-link-hover)' },
  { tag: tags.string, color: 'var(--color-status-success)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--color-status-attention)' },
  { tag: tags.comment, color: 'var(--color-content-muted)', fontStyle: 'italic' },
]);

export function codeLanguageExtensions(language: CodeLanguage): Extension[] {
  switch (language) {
    case 'markdown':
      return [markdown(), syntaxHighlighting(markdownHighlight)];
    case 'json':
      return [json(), syntaxHighlighting(jsonHighlight)];
    case 'yaml':
      return [yamlStream, syntaxHighlighting(codeHighlight)];
    case 'xml':
      return [xmlStream, syntaxHighlighting(codeHighlight)];
    case 'code':
      return [genericCodeStream, syntaxHighlighting(codeHighlight)];
    case 'plain':
      return [];
  }
}
