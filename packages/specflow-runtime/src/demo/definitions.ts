import type {
  ArchetypeDefinition,
  DocumentTypeDefinition,
} from '@nevo/specflow-contracts/documents';

/*
 * The definitions `nevo-specflow definitions install` writes into a project, copied from the
 * Engine's seeds (`packages/specflow-engine/definitions`) so the demo catalogue uses the product's
 * own texts and templates. `definitions.test.ts` fails when the seeds change and this copy does not.
 * Generated; edit the seeds, not this file.
 */

export const seedDocumentTypes: readonly DocumentTypeDefinition[] = [
  {
    id: 'architecture',
    title: 'Architecture',
    description:
      'Structural analysis: boundaries, options considered, constraints and the chosen structure.',
    useWhen: 'The work reshapes modules, ownership or dependencies, or answers a design question.',
    instructions:
      'Describe the structure: the problem, the boundaries and owners involved, the options considered with their trade-offs, the chosen structure and the constraints it imposes. Make dependencies and the direction of change explicit.',
    defaultFilename: 'architecture.md',
    icon: 'boxes',
  },
  {
    id: 'backend',
    title: 'Backend',
    description:
      'Server-side design: contracts, data and ownership, invariants, error cases, recovery and verification.',
    useWhen: 'The change needs new or changed APIs, persistence, Engine or Runtime behaviour.',
    instructions:
      'Describe the server-side contract: the owning module, data and persistence, API and event shapes (by reference to the authoritative contract), invariants, error codes and recovery, and how each is verified (unit versus integration). Do not describe screens.',
    defaultFilename: 'backend.md',
    icon: 'server',
  },
  {
    id: 'behaviour',
    title: 'Behaviour',
    description:
      'Observable product behaviour: scenarios, rules, edge cases and acceptance scenarios, independent of layout and implementation.',
    useWhen: 'The change alters what the product does for a user or a caller.',
    instructions:
      'Describe what the product does as observable scenarios (given/when/then or short numbered steps), the rules behind them and the edge and failure cases, in the terms of the user or caller. Do not describe screens, layout or implementation. Every acceptance scenario must be verifiable by someone who has not read the code.',
    defaultFilename: 'behaviour.md',
    icon: 'list-ordered',
  },
  {
    id: 'decisions',
    title: 'Decisions',
    description: 'Recorded decisions: context, options, decision and consequences.',
    useWhen: 'A choice with lasting consequences was made and should not be rediscovered.',
    instructions:
      'Record each decision as context, the options considered, the decision and its consequences, one decision per section, with who decided and when if known. Record decisions that are costly to rediscover, not routine choices.',
    defaultFilename: 'decisions.md',
    icon: 'scale',
  },
  {
    id: 'mockup',
    title: 'Mockup',
    description:
      'A chosen design of one screen or one way through the product, as an HTML page or an image.',
    useWhen: 'The owner chose a design of a screen and later work has to follow exactly that one.',
    instructions:
      'Hand over the chosen version of the artifact when you finish the step, one file for each screen or way through. A mockup that only shows a look may be an image or an HTML page; a mockup of a way through is interactive HTML, in which its actions work and its states can be seen. The mockup shows the look and the behaviour; the decisions and rules behind it are in the visual identity, UX and behaviour documents. When the design changes, hand the new version over to the same path. Only the owner can delete a document: name the mockups that are no longer valid and ask for their deletion. A mockup is a contract only while "Flows" of the UX document or "Reference screens" of the visual identity names it.',
    defaultFilename: 'mockup.html',
  },
  {
    id: 'note',
    title: 'Note',
    description: 'Supporting free-form material that fits no other type.',
    useWhen: 'A file belongs to the Specification but has no more specific type.',
    instructions:
      'Use for supporting material that fits no other type. Start with one sentence saying why the note belongs to this Specification.',
    defaultFilename: 'note.md',
  },
  {
    id: 'overview',
    title: 'Overview',
    description:
      'Entry point of the Specification: context, goal, non-goals, constraints, affected areas, acceptance criteria.',
    useWhen: 'Always. Every Specification has exactly one, and it cannot be deleted.',
    instructions:
      'Write this first and keep it current. State the context and the goal in plain terms, list explicit non-goals and constraints, name the affected areas, and write acceptance criteria that can be checked. Link to the other documents instead of repeating their content. Do not put detailed design here.',
    defaultFilename: 'overview.md',
    icon: 'telescope',
  },
  {
    id: 'research',
    title: 'Research',
    description:
      'Findings and evidence gathered before or during the work: questions, sources, results.',
    useWhen: 'Facts must be established before a decision or implementation.',
    instructions:
      'Record the questions asked, the sources consulted (with locations) and the findings, separating fact from interpretation. State what remains unknown.',
    defaultFilename: 'research.md',
    icon: 'file-search',
  },
  {
    id: 'user-story',
    title: 'User story',
    description:
      'One or more user stories (as a ... I want ... so that ...) with their acceptance criteria.',
    useWhen: 'The team works from stories and wants them kept next to the specification.',
    instructions:
      "Write stories as 'As a <role> I want <capability> so that <benefit>', each with acceptance criteria. Keep stories small and independent and link them to the behaviour they imply.",
    defaultFilename: 'user-story.md',
    icon: 'user-pen',
  },
  {
    id: 'ux',
    title: 'UX',
    description:
      'The user-experience contract: flows, screens, states, copy, responsive behaviour and accessibility.',
    useWhen: 'The change has a user-facing interface or alters an existing one.',
    instructions:
      'Describe the user journey: flows, each screen and its states (empty, loading, error, success), the exact copy, responsive behaviour and accessibility. Reference existing patterns and name what is new. Do not restate behaviour rules; link to the behaviour document.',
    defaultFilename: 'ux.md',
    icon: 'panels-top-left',
  },
  {
    id: 'visual-identity',
    title: 'Visual identity',
    description:
      'The look of one product: its direction in one sentence, the rules that follow, patterns of screens, reference screens and rejected directions.',
    useWhen: 'The look of a product is decided and its later screens have to follow it.',
    instructions:
      'Start with the direction in one sentence. Write the rules as decisions that exclude something: type with sizes, colours with their values and meaning, spacing, controls and their states, pictures or density, tone of the texts. Describe the pattern of each kind of screen, name the mockups that are its reference, and give the reason for every rejected direction. Somebody who has only this document and the mockups must be able to design the next screen.',
    defaultFilename: 'visual-identity.md',
  },
];

export const seedArchetypes: readonly ArchetypeDefinition[] = [
  {
    id: 'architecture',
    version: 1,
    title: 'Architecture',
    description:
      'A structural change or design question: an architecture analysis plus recorded decisions, suggested and preselected.',
    useWhen:
      'The work reshapes modules, ownership or dependencies, or answers a design question without a user-facing change.',
    instructions:
      'Start with the overview, state the problem in the architecture document, record each decision in decisions as it is made and use research for evidence. Do not describe user-facing behaviour here; link to a feature Specification if one exists.',
    requirements: [
      {
        documentType: 'overview',
        minCount: 1,
      },
    ],
    templates: [
      {
        id: 'overview',
        documentType: 'overview',
        filename: 'overview.md',
        include: 'always',
        instructions:
          'Fill Context and Goal first; leave a section empty rather than inventing content.',
        content:
          '---\nid: spec.{{slug}}\ntype: change\ntitle: {{specificationTitleJson}}\nstatus: draft\nchange: {{slug}}\n---\n\n# {{specificationTitle}}\n\n## Context\n\n## Goal\n\n<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->\n\n{{goalOrPrompt}}\n\n## Non-goals\n\n## Constraints\n\n## Affected Areas\n\n## Acceptance Criteria & Verification\n',
      },
      {
        id: 'architecture',
        documentType: 'architecture',
        filename: 'architecture.md',
        include: 'optional',
        preselected: true,
        instructions: 'Give at least two options with trade-offs before the chosen structure.',
        content:
          '# Architecture\n\n## Context\n\n## Options considered\n\n## Chosen structure\n\n## Constraints\n',
      },
      {
        id: 'decisions',
        documentType: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        preselected: true,
        instructions:
          'Add one section block per decision; do not rewrite earlier decisions, supersede them.',
        content: '# Decisions\n\n## Context\n\n## Options\n\n## Decision\n\n## Consequences\n',
      },
      {
        id: 'research',
        documentType: 'research',
        filename: 'research.md',
        include: 'optional',
        instructions: 'List the questions first; every finding cites a source.',
        content: '# Research\n\n## Questions\n\n## Sources\n\n## Findings\n',
      },
      {
        id: 'note',
        documentType: 'note',
        filename: 'note.md',
        include: 'optional',
        instructions: 'State why this note belongs here.',
        content: '# Note\n',
      },
    ],
    execution: {
      workflow: 'specification-standard',
      taskTypes: ['implementation', 'ui-implementation'],
    },
  },
  {
    id: 'feature',
    version: 1,
    title: 'Feature',
    description:
      'A full slice of a product capability: observable behaviour, user experience and backend design, in addition to the overview. Behaviour, UX and backend documents are suggested and preselected; user stories are an optional suggestion.',
    useWhen: 'One change spans what the product does, how it looks and how the server supports it.',
    instructions:
      'Start with the overview, then behaviour, then UX, then backend, keeping each to its own concern and linking between them. Add user stories only when the team works from stories. Treat the backend document as the contract that the UI and tests are checked against.',
    requirements: [
      {
        documentType: 'overview',
        minCount: 1,
      },
    ],
    templates: [
      {
        id: 'overview',
        documentType: 'overview',
        filename: 'overview.md',
        include: 'always',
        instructions:
          'Fill Context and Goal first; leave a section empty rather than inventing content.',
        content:
          '---\nid: spec.{{slug}}\ntype: change\ntitle: {{specificationTitleJson}}\nstatus: draft\nchange: {{slug}}\n---\n\n# {{specificationTitle}}\n\n## Context\n\n## Goal\n\n<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->\n\n{{goalOrPrompt}}\n\n## Non-goals\n\n## Constraints\n\n## Affected Areas\n\n## Acceptance Criteria & Verification\n',
      },
      {
        id: 'behaviour',
        documentType: 'behaviour',
        filename: 'behaviour.md',
        include: 'optional',
        preselected: true,
        instructions:
          'Write scenarios before rules; each acceptance scenario must be independently checkable.',
        content:
          '# Behaviour\n\n## Scenarios\n\n## Rules\n\n## Edge cases\n\n## Acceptance scenarios\n',
      },
      {
        id: 'ux',
        documentType: 'ux',
        filename: 'ux.md',
        include: 'optional',
        preselected: true,
        instructions: 'Cover every state of every screen, including empty and error.',
        content:
          '# UX\n\n## Flows\n\n## Screens and states\n\n## Copy\n\n## Responsive behaviour\n\n## Accessibility\n',
      },
      {
        id: 'backend',
        documentType: 'backend',
        filename: 'backend.md',
        include: 'optional',
        preselected: true,
        instructions: 'Name the owner of each contract and mark every test as unit or integration.',
        content:
          '# Backend\n\n## Contracts\n\n## Data and ownership\n\n## Invariants\n\n## Errors and recovery\n\n## Verification\n',
      },
      {
        id: 'user-story',
        documentType: 'user-story',
        filename: 'user-story.md',
        include: 'optional',
        instructions: 'One story per section; keep acceptance criteria testable.',
        content: '# User story\n\n## Story\n\n## Acceptance criteria\n',
      },
      {
        id: 'decisions',
        documentType: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        instructions:
          'Add one section block per decision; do not rewrite earlier decisions, supersede them.',
        content: '# Decisions\n\n## Context\n\n## Options\n\n## Decision\n\n## Consequences\n',
      },
      {
        id: 'research',
        documentType: 'research',
        filename: 'research.md',
        include: 'optional',
        instructions: 'List the questions first; every finding cites a source.',
        content: '# Research\n\n## Questions\n\n## Sources\n\n## Findings\n',
      },
    ],
    execution: {
      workflow: 'specification-standard',
    },
  },
  {
    id: 'minimal',
    version: 1,
    title: 'Minimal',
    description: 'A single overview document.',
    useWhen:
      'The work is small, well understood, or exploratory, and you do not yet know which further documents it needs.',
    instructions:
      'Write the overview first. If the work grows beyond one document, add documents from the suggestions or classify existing files; do not duplicate content across documents.',
    requirements: [
      {
        documentType: 'overview',
        minCount: 1,
      },
    ],
    templates: [
      {
        id: 'overview',
        documentType: 'overview',
        filename: 'overview.md',
        include: 'always',
        instructions:
          'Fill Context and Goal first; leave a section empty rather than inventing content.',
        content:
          '---\nid: spec.{{slug}}\ntype: change\ntitle: {{specificationTitleJson}}\nstatus: draft\nchange: {{slug}}\n---\n\n# {{specificationTitle}}\n\n## Context\n\n## Goal\n\n<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->\n\n{{goalOrPrompt}}\n\n## Non-goals\n\n## Constraints\n\n## Affected Areas\n\n## Acceptance Criteria & Verification\n',
      },
      {
        id: 'decisions',
        documentType: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        instructions:
          'Add one section block per decision; do not rewrite earlier decisions, supersede them.',
        content: '# Decisions\n\n## Context\n\n## Options\n\n## Decision\n\n## Consequences\n',
      },
      {
        id: 'research',
        documentType: 'research',
        filename: 'research.md',
        include: 'optional',
        instructions: 'List the questions first; every finding cites a source.',
        content: '# Research\n\n## Questions\n\n## Sources\n\n## Findings\n',
      },
      {
        id: 'note',
        documentType: 'note',
        filename: 'note.md',
        include: 'optional',
        instructions: 'State why this note belongs here.',
        content: '# Note\n',
      },
    ],
    execution: {
      workflow: 'specification-standard',
    },
  },
  {
    id: 'new-product',
    version: 1,
    title: 'New product',
    description:
      'A whole new product or application: its look and screens are designed and accepted first, then its behaviour is described, and the solution is designed and built in Tasks.',
    useWhen:
      'The product does not exist yet: its look, screens, behaviour and solution are all decided here, then built.',
    instructions:
      'overview.md says who the product is for, the goal and the scope. research.md holds the measured references, visual-identity.md the decisions about the look, ux.md the ways through and every screen, and the mockups it names show them. behaviour.md holds the rules, permissions, background processes and edge cases that the screens do not show. architecture.md starts from what the accepted screens and the behaviour need. The identity belongs to this Specification and is not a rule of the repository.',
    requirements: [
      {
        documentType: 'overview',
        minCount: 1,
      },
      {
        documentType: 'research',
        minCount: 1,
      },
      {
        documentType: 'visual-identity',
        minCount: 1,
      },
      {
        documentType: 'ux',
        minCount: 1,
      },
      {
        documentType: 'behaviour',
        minCount: 1,
      },
      {
        documentType: 'architecture',
        minCount: 1,
      },
    ],
    templates: [
      {
        id: 'overview',
        documentType: 'overview',
        filename: 'overview.md',
        include: 'always',
        instructions:
          'Fill Context and Goal first; leave a section empty rather than inventing content.',
        content:
          '---\nid: spec.{{slug}}\ntype: change\ntitle: {{specificationTitleJson}}\nstatus: draft\nchange: {{slug}}\n---\n\n# {{specificationTitle}}\n\n## Context\n\n## Goal\n\n<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->\n\n{{goalOrPrompt}}\n\n## Non-goals\n\n## Constraints\n\n## Affected Areas\n\n## Acceptance Criteria & Verification\n',
      },
      {
        id: 'research',
        documentType: 'research',
        filename: 'research.md',
        include: 'always',
        instructions: 'List the questions first; every finding cites a source.',
        content: '# Research\n\n## Questions\n\n## Sources\n\n## Findings\n',
      },
      {
        id: 'visual-identity',
        documentType: 'visual-identity',
        filename: 'visual-identity.md',
        include: 'always',
        instructions:
          'Write only what was decided. Add the sections "Rules", "Screen patterns" and "Reference screens" with the representative screens.',
        content: '# Visual identity\n\n## Direction\n\n## Rejected directions\n',
      },
      {
        id: 'ux',
        documentType: 'ux',
        filename: 'ux.md',
        include: 'always',
        instructions: 'Cover every state of every screen, including empty and error.',
        content:
          '# UX\n\n## Flows\n\n## Screens and states\n\n## Copy\n\n## Responsive behaviour\n\n## Accessibility\n',
      },
      {
        id: 'behaviour',
        documentType: 'behaviour',
        filename: 'behaviour.md',
        include: 'always',
        instructions:
          'Write scenarios before rules; each acceptance scenario must be independently checkable.',
        content:
          '# Behaviour\n\n## Scenarios\n\n## Rules\n\n## Edge cases\n\n## Acceptance scenarios\n',
      },
      {
        id: 'architecture',
        documentType: 'architecture',
        filename: 'architecture.md',
        include: 'always',
        instructions: 'Give at least two options with trade-offs before the chosen structure.',
        content:
          '# Architecture\n\n## Context\n\n## Options considered\n\n## Chosen structure\n\n## Constraints\n',
      },
      {
        id: 'backend',
        documentType: 'backend',
        filename: 'backend.md',
        include: 'optional',
        preselected: true,
        instructions: 'Name the owner of each contract and mark every test as unit or integration.',
        content:
          '# Backend\n\n## Contracts\n\n## Data and ownership\n\n## Invariants\n\n## Errors and recovery\n\n## Verification\n',
      },
      {
        id: 'decisions',
        documentType: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        instructions:
          'Add one section block per decision; do not rewrite earlier decisions, supersede them.',
        content: '# Decisions\n\n## Context\n\n## Options\n\n## Decision\n\n## Consequences\n',
      },
    ],
    execution: {
      workflow: 'specification-new-product',
    },
  },
  {
    id: 'visual-identity',
    version: 1,
    title: 'Visual identity',
    description:
      'The look of one product, chosen by the owner on real screens: references, a visual identity document and mockups. It builds nothing.',
    useWhen: 'Only the look of a product has to be found or changed. Nothing is built here.',
    instructions:
      'overview.md says who the product is for, the kind of its screens and what is wanted. research.md holds the measured references, visual-identity.md the decisions, and the mockups show them. The identity belongs to this Specification and is not a rule of the repository; a Specification that builds the product refers to it.',
    requirements: [
      {
        documentType: 'overview',
        minCount: 1,
      },
      {
        documentType: 'research',
        minCount: 1,
      },
      {
        documentType: 'visual-identity',
        minCount: 1,
      },
    ],
    templates: [
      {
        id: 'overview',
        documentType: 'overview',
        filename: 'overview.md',
        include: 'always',
        instructions:
          'Fill Context and Goal first; leave a section empty rather than inventing content.',
        content:
          '---\nid: spec.{{slug}}\ntype: change\ntitle: {{specificationTitleJson}}\nstatus: draft\nchange: {{slug}}\n---\n\n# {{specificationTitle}}\n\n## Context\n\n## Goal\n\n<!-- Initial goal captured when this specification was created; refine or rewrite it freely. -->\n\n{{goalOrPrompt}}\n\n## Non-goals\n\n## Constraints\n\n## Affected Areas\n\n## Acceptance Criteria & Verification\n',
      },
      {
        id: 'research',
        documentType: 'research',
        filename: 'research.md',
        include: 'always',
        instructions: 'List the questions first; every finding cites a source.',
        content: '# Research\n\n## Questions\n\n## Sources\n\n## Findings\n',
      },
      {
        id: 'visual-identity',
        documentType: 'visual-identity',
        filename: 'visual-identity.md',
        include: 'always',
        instructions:
          'Write only what was decided. Add the sections "Rules", "Screen patterns" and "Reference screens" with the representative screens.',
        content: '# Visual identity\n\n## Direction\n\n## Rejected directions\n',
      },
    ],
    execution: {
      workflow: 'specification-visual-identity',
    },
  },
];
