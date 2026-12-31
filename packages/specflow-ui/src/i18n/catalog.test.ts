import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import en from './locales/en.json';
import pl from './locales/pl.json';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url));
const pluralForms = ['one', 'few', 'many', 'other'] as const;

function flatten(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') {
    return { [prefix]: value };
  }

  if (typeof value !== 'object' || value === null) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, nested]) =>
      Object.entries(flatten(nested, prefix ? `${prefix}.${key}` : key)),
    ),
  );
}

/** Every TypeScript file that may translate a key: sources, stories, tests and story support. */
function allFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : allFiles(path);
    }

    return /\.tsx?$/.test(entry.name) && entry.name !== 'catalog.test.ts' ? [path] : [];
  });
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test-support' ? [] : sourceFiles(path);
    }

    return /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const plKeys = Object.keys(flatten(pl));
const enKeys = Object.keys(flatten(en));
const namespaces = new Set(plKeys.map((key) => key.split('.')[0]));
const pluralBase = (key: string) => key.replace(/_(one|few|many|other)$/, '');
const catalogueBases = new Set(plKeys.map(pluralBase));

describe('message catalogues', () => {
  it('have identical key sets in Polish and English', () => {
    expect(enKeys.sort()).toEqual(plKeys.sort());
  });

  it('define every plural form (Polish needs one, few, many and other) in both languages', () => {
    for (const keys of [plKeys, enKeys]) {
      const bases = new Set(
        keys.filter((key) => /_(one|few|many|other)$/.test(key)).map(pluralBase),
      );
      for (const base of bases) {
        for (const form of pluralForms) {
          expect(keys, `${base}_${form}`).toContain(`${base}_${form}`);
        }
      }
    }
  });

  it('do not copy Polish text into English (except listed product names and templates)', () => {
    const enMessages = flatten(en);
    const plMessages = flatten(pl);
    // Product names and message templates that are the same in both languages.
    const sameInBoth = new Set([
      'create.workspace.settings.unavailableReason',
      'create.workspace.rows.actionLabel',
      'documents.tree.skippedItem',
      'documents.tabs.typeAndPath',
      'common.pullRequestNumber',
      // "{{first}} · {{second}}": two parts that are translated where they are made.
      'git.page.pulls.beside',
      // "Commit {{commit}}: {{result}}": the result is translated where it is made.
      'git.page.pulls.commitCi',
      'git.next.request',
      'playground.title',
      // A shell command, the same in every language.
      'create.archetype.installCommand',
      // "Model" is the same word in Polish; nothing else in the string is translatable.
      'sessions.context.sessionDetails.contextWindowScopeModelOnly',
      // "{{session}}: {{why}}": both parts are translated where they are made.
      'workflowExecution.agent.session.unavailable.segment',
      // "Limit 100%": the same word in both languages (owner, Round 12).
      'create.provider.limitUsedUp',
      // "{{provider}}, model {{model}}": the same template in both languages (accepted copy).
      'sessions.list.agent',
      // "{{provider}}: {{status}}": the start screen's line about one unavailable agent.
      'sessionStart.diagnostics.oneUnavailable',
      // "{{title}} · {{key}}": which Specification the Close dialog is about.
      'workflowExecution.close.subject',
      // "{{title}} · {{count}}": a group heading template, the same in both languages.
      'workflowExecution.exit.groupHeading',
      // "{{agent}} · {{cause}}": the Switch agent dialog's description, the agent and why it stopped.
      'switchAgent.dialog.description',
      // "{{limit}} · {{time}}": a limit's short reason with when it resets.
      'switchAgent.limitHintAt',
      // "{{content}} · {{relation}}": the document state label template (A6).
      'documents.state.withContent',
      // "{{action}} · {{task}}": a list row's attention action on a Task.
      'specifications.summary.attentionOnTask',
      // "{{branch}} → {{base}}": the branches of a new pull request.
      'git.changeRequests.create.fromInto',
      // "{{question}} → {{answer}}": a question and its answer in the work inspector.
      'managedSession.workInspector.question.answer',
      // "{{verb}} · {{subject}}": a running tool's live line, its operation then what it acts on.
      'managedSession.workSummary.live.toolOn',
      // A limit window's short length ("5 h", "7 d", "30 min"), the same units in both languages.
      'sessions.limits.windowShortHours',
      'sessions.limits.windowShortDays',
      'sessions.limits.windowShortMinutes',
      // "{{group}} · {{window}}" / "{{group}}, {{window}}": a model group's limit window.
      'sessions.limits.groupWindow',
      'sessions.limits.spokenGroupWindow',
      // "{{author}}, {{time}}": who changed an agent note and when.
      'agentNotes.page.byAt',
      // Technical English token terminology intentionally kept in both locales (#294).
      'sessions.context.sessionDetails.tokensStatLabel',
      'sessions.context.sessionDetails.uncachedInputTokens',
      'sessions.context.sessionDetails.cacheReadTokens',
      'sessions.context.sessionDetails.cacheWriteTokens',
      'sessions.context.sessionDetails.reasoningTokens',
      // "Agent: {{agent}}": "Agent" is the same word in Polish (the owner's copy of the history).
      'git.history.byAgent',
      // "{{role}} ({{places}})": a role a user has only in some places.
      'settings.access.roleIn',
      // "Effort: {{range}}": effort keeps its English name in Polish.
      'settings.agents.efforts',
      // "SpecFlow": the source of a built-in default.
      'settings.origin.name.default',
      'settings.server.onlyPort',
      // Git's own words, and a template around the result of CI.
      'git.changeRequests.draftWithResult',
      'git.changeRequests.one.pull-request',
      'git.changeRequests.one.merge-request',
      'git.changeRequests.mergeDialog.methods.merge.name',
      'git.changeRequests.mergeDialog.methods.merge.short',
      'git.changes.conflictBase',
      'git.page.commits_one',
      'git.page.section.pull',
      // "{{first}} {{second}}": two sentences after each other.
      'git.page.sentences',
    ]);
    const identical = plKeys.filter(
      (key) =>
        plMessages[key] === enMessages[key] &&
        /\s/.test(plMessages[key] ?? '') &&
        !sameInBoth.has(key),
    );
    expect(identical).toEqual([]);
  });

  it('contain no key that nothing translates', () => {
    const text = [
      ...allFiles(sourceRoot),
      ...allFiles(fileURLToPath(new URL('../../test-support', import.meta.url))),
    ]
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    // A key built at run time (a template literal ending in `${...}` after a static prefix) keeps
    // everything below that prefix, except the two prefixes whose subtree is wider than what is
    // built: those list the keys they really build.
    const broad = new Set(['specifications.', 'taskDetails.']);
    const dynamicPrefixes = [
      ...new Set(
        [...text.matchAll(/[`'"]([A-Za-z0-9_.-]+\.)(?:\$\{|['"`]\s*\+)/g)].map(
          (match) => match[1] ?? '',
        ),
      ),
    ].filter((prefix) => !broad.has(prefix));
    const built = [
      ...['noResults', 'emptyCurrent', 'emptyArchive'].flatMap((kind) => [
        `specifications.${kind}`,
        `specifications.${kind}Description`,
      ]),
      'taskDetails.startedAt',
      'taskDetails.completedAt',
    ];
    // Every quoted run of key characters in the sources, read in one pass (a lookahead, so runs that
    // share a quote are all found): the same answer as searching the text for each quoted key,
    // without one search of the whole source per key.
    const quoted = new Set(
      [...text.matchAll(/(?=(['"`])([A-Za-z0-9_.-]+)\1)/g)].map((match) => match[2] ?? ''),
    );
    const unused = [...catalogueBases].filter(
      (key) =>
        !built.includes(key) &&
        !dynamicPrefixes.some((prefix) => key.startsWith(prefix)) &&
        !quoted.has(key),
    );
    expect(unused).toEqual([]);
  });

  it('contain every literal key that source files translate', () => {
    // Keys passed to `t(...)`, `message(...)`, `translateNow(...)`, `i18nKey=` or `key:` (message objects).
    const literal =
      /(?:bt\(\s*|bmessage\(\s*|btranslateNow\(\s*|i18nKey=\{?\s*|bkey:\s*)['"`]([a-z][A-Za-z]*(?:\.[A-Za-z0-9_-]+)+\.?)(['"`]|\$\{)/g;
    const missing: string[] = [];
    for (const file of sourceFiles(sourceRoot)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(literal)) {
        const key = match[1] ?? '';
        if (!namespaces.has(key.split('.')[0])) {
          continue;
        }

        if (match[2] === '${') {
          // Dynamic key: the static prefix must lead to at least one catalogue entry.
          if (!plKeys.some((entry) => entry.startsWith(key))) {
            missing.push(`${file}: ${key}\${…}`);
          }
        } else if (!catalogueBases.has(key) && !plKeys.includes(key)) {
          missing.push(`${file}: ${key}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });
});
