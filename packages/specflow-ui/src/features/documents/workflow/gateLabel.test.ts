import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage } from '../../../i18n/message';
import {
  specificationNotesGate,
  testPlanDraftsGate,
} from '../../tasks/execution/projections.stories-support';
import { draftsGateNeed, gateLine } from './gateLabel';

const i18n = createSpecFlowI18n('en');
const text = (value: Parameters<typeof translateMessage>[1]) =>
  translateMessage(i18n.t, value, 'en');

/** A gate without a declared label: the Engine's derived `label` is never read. */
const derived = (documentType: string, requiredSections: string[]) => ({
  label: 'derived by the Engine, not shown',
  labelDeclared: false,
  documentType,
  requiredSections,
});
const declared = (label: string, requiredSections: string[]) => ({
  label,
  labelDeclared: true,
  documentType: 'task',
  requiredSections,
});
const unmet = (missingSections: string[]) =>
  ({ status: 'unsatisfied', reason: 'sections-missing', missingSections }) as const;

describe('gateLine', () => {
  it('words a notes gate by its note scope and counts the open notes', () => {
    const unmetNotes = gateLine(specificationNotesGate(2));
    expect(text(unmetNotes.label)).toBe('No agent note about the whole specification is open');
    expect(text(unmetNotes.detail!)).toBe('not yet · 2 notes are open:');
    expect(unmetNotes.open).toBe(true);
    const all = gateLine({ ...specificationNotesGate(0), noteScope: 'all' });
    expect(text(all.label)).toBe('No agent note of the specification is open');
    expect(all.detail).toBeUndefined();
    expect(
      gateLine({ ...specificationNotesGate(1), label: 'Notes handled', labelDeclared: true }).label,
    ).toBe('Notes handled');
  });

  it('says a derived gate with the file name, never the type id, and "not yet" once', () => {
    const line = gateLine(
      { ...derived('behaviour', ['Acceptance']), ...unmet(['Acceptance']) },
      'behaviour.md',
    );

    expect(text(line.label)).toBe('behaviour.md has an Acceptance section');
    expect(line.detail && text(line.detail)).toBe('not yet');
    expect(line.namesDocument).toBe(true);
  });

  it('falls back to the document type and names only the sections still missing', () => {
    const line = gateLine({
      ...derived('behaviour', ['Acceptance', 'Risks']),
      ...unmet(['Risks']),
    });

    expect(text(line.label)).toBe('A Behaviour document has the Acceptance and Risks sections');
    expect(line.detail && text(line.detail)).toBe('not yet · Risks section missing');
  });

  it('keeps a declared label and does not repeat the sections it names', () => {
    expect(
      text(
        gateLine({
          ...declared('task.md has a Verification section', ['Verification']),
          ...unmet(['Verification']),
        }).detail!,
      ),
    ).toBe('not yet');
    expect(
      text(
        gateLine({
          ...declared('Review done', ['Review notes', 'Risks']),
          ...unmet(['Review notes', 'Risks']),
        }).detail!,
      ),
    ).toBe('not yet · Review notes and Risks sections missing');
  });

  it('says "not yet" for a document not registered yet, and why for one that cannot be met', () => {
    const gate = derived('findings', []);
    expect(text(gateLine({ ...gate, status: 'unsatisfied', reason: 'no-document' }).label)).toBe(
      'A Findings document',
    );
    expect(text(gateLine({ ...gate, status: 'unsatisfied', reason: 'no-document' }).detail!)).toBe(
      'not yet',
    );
    expect(text(gateLine({ ...gate, status: 'unsatisfied', reason: 'file-missing' }).detail!)).toBe(
      'its file is missing',
    );
  });

  it('says initial content only for a non-baseline gate whose document is still at it', () => {
    const line = gateLine(
      {
        ...derived('behaviour', []),
        content: 'non-baseline',
        status: 'unsatisfied',
        reason: 'content-baseline',
      },
      'behaviour.md',
    );

    expect(text(line.label)).toBe('behaviour.md is written');
    expect(text(line.detail!)).toBe('not yet · initial content only');
    expect(line.open).toBe(true);
  });

  describe('a drafts gate', () => {
    const drafts = (reasons: ('content-baseline' | 'sections-missing')[]) =>
      reasons.map((reason, index) => ({
        taskId: `t-${index + 1}`,
        title: `Task ${index + 1}`,
        reason,
      }));
    const gate = (failing: ReturnType<typeof drafts>) => ({
      ...derived('task', []),
      content: 'non-baseline' as const,
      scope: { kind: 'drafts' as const, specId: 'sso' },
      status: 'unsatisfied' as const,
      reason: failing[0]?.reason ?? ('content-baseline' as const),
      drafts: failing,
    });

    it('says what each draft needs, never one file name, and counts the drafts that fail it', () => {
      const line = gateLine(gate(drafts(['content-baseline', 'content-baseline'])), 'task.md');

      expect(text(line.label)).toBe("Each draft task's scope is written");
      expect(line.namesDocument).toBe(false);
      expect(text(line.detail!)).toBe('not yet · 2 tasks have initial content only:');
      expect(text(gateLine(gate(drafts(['content-baseline']))).detail!)).toBe(
        'not yet · 1 task has initial content only:',
      );
    });

    it('counts drafts failing for another reason without calling them initial content', () => {
      const line = gateLine(gate(drafts(['content-baseline', 'sections-missing'])));

      expect(text(line.detail!)).toBe('not yet · 2 tasks do not meet it:');
    });

    it('names another document type with both conditions it declares (sections and content)', () => {
      const gate = testPlanDraftsGate(2);
      const line = gateLine(gate);

      expect(text(line.label)).toBe(
        "Each draft task's Test plan document is written and has a Verification section",
      );
      expect(text(line.detail!)).toBe('not yet · 2 tasks do not meet it:');
      expect(text(draftsGateNeed(gate)!)).toBe(
        'To finish, each listed task needs a Test plan document with a Verification section, written or its initial content accepted.',
      );
      const pl = createSpecFlowI18n('pl');
      expect(translateMessage(pl.t, line.label, 'pl')).toBe(
        'Dokument typu Test plan każdego szkicu zadania jest napisany i ma sekcję Verification',
      );
      expect(translateMessage(pl.t, draftsGateNeed(gate)!, 'pl')).toBe(
        'Aby zakończyć, każde wymienione zadanie musi mieć dokument typu Test plan z sekcją Verification, napisany albo z zaakceptowaną treścią początkową.',
      );
    });

    it('says each condition alone, and the Task scope in its own words', () => {
      const base = testPlanDraftsGate(1);
      const { content: _content, ...sectionsOnly } = base;
      expect(text(gateLine(sectionsOnly).label)).toBe(
        "Each draft task's Test plan document has a Verification section",
      );
      expect(text(draftsGateNeed(sectionsOnly)!)).toBe(
        'To finish, each listed task needs a Test plan document with a Verification section.',
      );
      expect(text(draftsGateNeed({ ...base, requiredSections: [] })!)).toBe(
        'To finish, each listed task needs a Test plan document, written or its initial content accepted.',
      );
      const scope = { ...base, documentType: 'task' };
      expect(text(gateLine(scope).label)).toBe(
        "Each draft task's scope is written and has a Verification section",
      );
      expect(text(draftsGateNeed(scope)!)).toBe(
        'To finish, each listed task needs a scope with a Verification section, written or its initial content used as scope.',
      );
      // Only more than the initial content: the Task scope sentence says it (`draftsGateFix`).
      expect(draftsGateNeed({ ...scope, requiredSections: [] })).toBeUndefined();
    });

    it('says both conditions of a gate on one document too', () => {
      const line = gateLine(
        {
          ...derived('behaviour', ['Acceptance']),
          content: 'non-baseline',
          ...unmet(['Acceptance']),
        },
        'behaviour.md',
      );

      expect(text(line.label)).toBe('behaviour.md is written and has an Acceptance section');
    });

    it('keeps a declared label and says the count in Polish', () => {
      const pl = createSpecFlowI18n('pl');
      const line = gateLine({
        ...gate(drafts(['content-baseline', 'content-baseline', 'content-baseline'])),
        label: 'Each draft has its scope',
        labelDeclared: true,
      });

      expect(line.label).toBe('Each draft has its scope');
      expect(translateMessage(pl.t, line.detail!, 'pl')).toBe(
        'jeszcze nie · 3 zadania mają tylko treść początkową:',
      );
    });
  });
});
