import type { DemoCatalogue } from '@nevo/specflow-contracts/demo';
// Representative built-in catalogue, copied from the owning YAML definitions for this mock.
export const proposalArchetypes: DemoCatalogue['archetypes'] = [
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
    firstStep: {
      id: 'requirements',
      title: 'Gather requirements',
      agent: true,
    },
    documents: [
      {
        id: 'overview',
        type: 'overview',
        title: 'overview',
        filename: 'overview.md',
        include: 'always',
        content: '',
      },
      {
        id: 'decisions',
        type: 'decisions',
        title: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        content: '',
      },
      {
        id: 'research',
        type: 'research',
        title: 'research',
        filename: 'research.md',
        include: 'optional',
        content: '',
      },
      {
        id: 'note',
        type: 'note',
        title: 'note',
        filename: 'note.md',
        include: 'optional',
        content: '',
      },
    ],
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
    firstStep: {
      id: 'requirements',
      title: 'Gather requirements',
      agent: true,
    },
    documents: [
      {
        id: 'overview',
        type: 'overview',
        title: 'overview',
        filename: 'overview.md',
        include: 'always',
        content: '',
      },
      {
        id: 'behaviour',
        type: 'behaviour',
        title: 'behaviour',
        filename: 'behaviour.md',
        include: 'optional',
        preselected: true,
        content: '',
      },
      {
        id: 'ux',
        type: 'ux',
        title: 'ux',
        filename: 'ux.md',
        include: 'optional',
        preselected: true,
        content: '',
      },
      {
        id: 'backend',
        type: 'backend',
        title: 'backend',
        filename: 'backend.md',
        include: 'optional',
        preselected: true,
        content: '',
      },
      {
        id: 'user-story',
        type: 'user-story',
        title: 'user-story',
        filename: 'user-story.md',
        include: 'optional',
        content: '',
      },
      {
        id: 'decisions',
        type: 'decisions',
        title: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        content: '',
      },
      {
        id: 'research',
        type: 'research',
        title: 'research',
        filename: 'research.md',
        include: 'optional',
        content: '',
      },
    ],
  },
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
    firstStep: {
      id: 'requirements',
      title: 'Gather requirements',
      agent: true,
    },
    documents: [
      {
        id: 'overview',
        type: 'overview',
        title: 'overview',
        filename: 'overview.md',
        include: 'always',
        content: '',
      },
      {
        id: 'architecture',
        type: 'architecture',
        title: 'architecture',
        filename: 'architecture.md',
        include: 'optional',
        preselected: true,
        content: '',
      },
      {
        id: 'decisions',
        type: 'decisions',
        title: 'decisions',
        filename: 'decisions.md',
        include: 'optional',
        preselected: true,
        content: '',
      },
      {
        id: 'research',
        type: 'research',
        title: 'research',
        filename: 'research.md',
        include: 'optional',
        content: '',
      },
      {
        id: 'note',
        type: 'note',
        title: 'note',
        filename: 'note.md',
        include: 'optional',
        content: '',
      },
    ],
  },
];
