// Catalogue copy from the owning built-in document-type definitions; no UX rewriting.
export const proposalDocumentTypes: Record<string, { title: string; useWhen: string }> = {
  overview: {
    title: 'Overview',
    useWhen: 'Always. Every Specification has exactly one, and it cannot be deleted.',
  },
  behaviour: {
    title: 'Behaviour',
    useWhen: 'The change alters what the product does for a user or a caller.',
  },
  ux: {
    title: 'UX',
    useWhen: 'The change has a user-facing interface or alters an existing one.',
  },
  backend: {
    title: 'Backend',
    useWhen: 'The change needs new or changed APIs, persistence, Engine or Runtime behaviour.',
  },
  'user-story': {
    title: 'User story',
    useWhen: 'The team works from stories and wants them kept next to the specification.',
  },
  decisions: {
    title: 'Decisions',
    useWhen: 'A choice with lasting consequences was made and should not be rediscovered.',
  },
  research: {
    title: 'Research',
    useWhen: 'Facts must be established before a decision or implementation.',
  },
  architecture: {
    title: 'Architecture',
    useWhen: 'The work reshapes modules, ownership or dependencies, or answers a design question.',
  },
  note: {
    title: 'Note',
    useWhen: 'A file belongs to the Specification but has no more specific type.',
  },
};
