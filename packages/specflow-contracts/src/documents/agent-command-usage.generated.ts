// GENERATED from the nevo-specflow program by packages/specflow/src/agent-broker/usage.test.ts.
// Do not edit: regenerate with `pnpm --filter @nevo/specflow exec vitest run src/agent-broker/usage.test.ts -u`.
import type { AgentCommandUsage } from './agent-command-usage';

export const AGENT_COMMAND_USAGE: Readonly<Record<string, AgentCommandUsage>> = {
  "specs list": {
    "arguments": [],
    "options": [
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Output structured JSON"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      }
    ]
  },
  "specs documents list": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      }
    ]
  },
  "specs documents read": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "document-id",
        "required": true,
        "variadic": false,
        "description": "Document id, or <document-id>#<section> for one section with its subsections (a section id, or its last slug when only one section ends in it)"
      }
    ],
    "options": [
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      }
    ]
  },
  "specs documents validate": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "tasks list": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "tasks inspect": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "task-id",
        "required": true,
        "variadic": false,
        "description": "Task id"
      }
    ],
    "options": [
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "workflow actions": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on this Task of the Specification instead of the Specification"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "workflow context": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on this Task of the Specification instead of the Specification"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "workflow findings list": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on this Task of the Specification instead of the Specification"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "workflow brief": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on this Task of the Specification instead of the Specification"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes list": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--status <status>",
        "long": "--status",
        "required": false,
        "description": "Only the notes in this status"
      },
      {
        "flags": "--view <view>",
        "long": "--view",
        "required": false,
        "description": "Only the open notes that need the owner's attention (attention), or the other open ones: given to Tasks, carried out by a step, or postponed (planned)"
      },
      {
        "flags": "--target-task <task-id>",
        "long": "--target-task",
        "required": false,
        "description": "Only the notes about this Task (an open note of a removed, cancelled or finished Task is about the Specification)"
      },
      {
        "flags": "--specification",
        "long": "--specification",
        "required": false,
        "description": "Only the notes about the whole Specification, including open notes of a removed, cancelled or finished Task"
      },
      {
        "flags": "--decision [phase]",
        "long": "--decision",
        "required": false,
        "description": "Only decision requests: open ones waiting for the owner (awaiting-owner), decided and not carried out (awaiting-execution), or all of them (any, the default)"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes read": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "note-id",
        "required": true,
        "variadic": false,
        "description": "Note id"
      }
    ],
    "options": [
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "docs get": {
    "arguments": [
      {
        "name": "ref",
        "required": true,
        "variadic": true,
        "description": "stable document ids; with --content also <id>#<sectionId> for one section of a document"
      }
    ],
    "options": [
      {
        "flags": "--content",
        "long": "--content",
        "required": false,
        "description": "also print the Markdown of every reference in the given order: the whole document, or the section with its subsections"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "emit JSON on stdout"
      }
    ]
  },
  "docs find": {
    "arguments": [
      {
        "name": "query",
        "required": true,
        "variadic": true,
        "description": "search terms (OR semantics)"
      }
    ],
    "options": [
      {
        "flags": "--type <type>",
        "long": "--type",
        "required": false,
        "description": "filter by doc type"
      },
      {
        "flags": "--status <status>",
        "long": "--status",
        "required": false,
        "description": "filter by status"
      },
      {
        "flags": "--scope <scope>",
        "long": "--scope",
        "required": false,
        "description": "filter by taxonomy scope"
      },
      {
        "flags": "--area <area>",
        "long": "--area",
        "required": false,
        "description": "filter by taxonomy area"
      },
      {
        "flags": "--tag <tag>",
        "long": "--tag",
        "required": false,
        "description": "filter by taxonomy tag"
      },
      {
        "flags": "--limit <n>",
        "long": "--limit",
        "required": false,
        "description": "maximum results; omitted means all matches"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "emit JSON on stdout"
      }
    ]
  },
  "docs search": {
    "arguments": [
      {
        "name": "question",
        "required": true,
        "variadic": true,
        "description": "the question, in your own words"
      }
    ],
    "options": [
      {
        "flags": "--limit <n>",
        "long": "--limit",
        "required": false,
        "description": "maximum documents"
      },
      {
        "flags": "--include-proposals",
        "long": "--include-proposals",
        "required": false,
        "description": "also return documents under the proposal prefixes"
      },
      {
        "flags": "--no-refresh",
        "long": "--no-refresh",
        "required": false,
        "description": "embed no documents; answer lexically unless the index is already complete"
      },
      {
        "flags": "--no-snippets",
        "long": "--no-snippets",
        "required": false,
        "description": "show no excerpt under each matching section"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "emit JSON on stdout"
      }
    ]
  },
  "specs documents add": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--path <path>",
        "long": "--path",
        "required": false,
        "description": "Path relative to the Specification folder (the Task folder with --task), e.g. architecture.md, never specs/active/...; required without --template"
      },
      {
        "flags": "--type <typeId>",
        "long": "--type",
        "required": false,
        "description": "Document type id; omitted: unclassified (a template brings its own)"
      },
      {
        "flags": "--template <templateId>",
        "long": "--template",
        "required": false,
        "description": "Template of the archetype of the Specification"
      },
      {
        "flags": "--catalogue-revision <revision>",
        "long": "--catalogue-revision",
        "required": false,
        "description": "Catalogue revision the template was read at (default: the current one)"
      },
      {
        "flags": "--content-file <path>",
        "long": "--content-file",
        "required": false,
        "description": "Read the text from this file"
      },
      {
        "flags": "--stdin",
        "long": "--stdin",
        "required": false,
        "description": "Read the text from standard input"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      },
      {
        "flags": "--operation-id <uuid>",
        "long": "--operation-id",
        "required": false,
        "description": "Stable operation UUID; reuse it to retry safely"
      },
      {
        "flags": "--wait",
        "long": "--wait",
        "required": false,
        "description": "Drain the commit queue and report the settled commit"
      },
      {
        "flags": "--wait-ms <ms>",
        "long": "--wait-ms",
        "required": false,
        "description": "Longest wait of --wait (default 30000)"
      }
    ]
  },
  "specs documents save": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "document-id",
        "required": true,
        "variadic": false,
        "description": "Document id"
      }
    ],
    "options": [
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "Revision of the document you read"
      },
      {
        "flags": "--content-file <path>",
        "long": "--content-file",
        "required": false,
        "description": "Read the text from this file"
      },
      {
        "flags": "--stdin",
        "long": "--stdin",
        "required": false,
        "description": "Read the text from standard input"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      },
      {
        "flags": "--operation-id <uuid>",
        "long": "--operation-id",
        "required": false,
        "description": "Stable operation UUID; reuse it to retry safely"
      },
      {
        "flags": "--wait",
        "long": "--wait",
        "required": false,
        "description": "Drain the commit queue and report the settled commit"
      },
      {
        "flags": "--wait-ms <ms>",
        "long": "--wait-ms",
        "required": false,
        "description": "Longest wait of --wait (default 30000)"
      }
    ]
  },
  "specs documents classify": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "document-id",
        "required": true,
        "variadic": false,
        "description": "Document id"
      }
    ],
    "options": [
      {
        "flags": "--type <typeId>",
        "long": "--type",
        "required": true,
        "description": "Document type id"
      },
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "Revision of the document you read"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      },
      {
        "flags": "--operation-id <uuid>",
        "long": "--operation-id",
        "required": false,
        "description": "Stable operation UUID; reuse it to retry safely"
      },
      {
        "flags": "--wait",
        "long": "--wait",
        "required": false,
        "description": "Drain the commit queue and report the settled commit"
      },
      {
        "flags": "--wait-ms <ms>",
        "long": "--wait-ms",
        "required": false,
        "description": "Longest wait of --wait (default 30000)"
      }
    ]
  },
  "specs documents accept-initial": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "document-id",
        "required": true,
        "variadic": false,
        "description": "Document id (\"task\" is the task.md of the Task given with --task)"
      }
    ],
    "options": [
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "Revision of the document you read"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      },
      {
        "flags": "--operation-id <uuid>",
        "long": "--operation-id",
        "required": false,
        "description": "Stable operation UUID; reuse it to retry safely"
      },
      {
        "flags": "--wait",
        "long": "--wait",
        "required": false,
        "description": "Drain the commit queue and report the settled commit"
      },
      {
        "flags": "--wait-ms <ms>",
        "long": "--wait-ms",
        "required": false,
        "description": "Longest wait of --wait (default 30000)"
      }
    ]
  },
  "specs documents authoring": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "document-id",
        "required": true,
        "variadic": false,
        "description": "Document id"
      }
    ],
    "options": [
      {
        "flags": "--state <state>",
        "long": "--state",
        "required": true,
        "description": "draft or ready"
      },
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "Saved document revision you read"
      },
      {
        "flags": "--expected-authoring-revision <revision>",
        "long": "--expected-authoring-revision",
        "required": true,
        "description": "Authoring metadata revision you read"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on the documents of this Task of the Specification (its main document is \"task\")"
      },
      {
        "flags": "--operation-id <uuid>",
        "long": "--operation-id",
        "required": false,
        "description": "Stable operation UUID; reuse it to retry safely"
      },
      {
        "flags": "--wait",
        "long": "--wait",
        "required": false,
        "description": "Drain the commit queue and report the settled commit"
      },
      {
        "flags": "--wait-ms <ms>",
        "long": "--wait-ms",
        "required": false,
        "description": "Longest wait of --wait (default 30000)"
      }
    ]
  },
  "tasks create": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--id <task-id>",
        "long": "--id",
        "required": true,
        "description": "Task id: lowercase letters, digits and dashes"
      },
      {
        "flags": "--title <title>",
        "long": "--title",
        "required": true,
        "description": "Title"
      },
      {
        "flags": "--type <task-type>",
        "long": "--type",
        "required": true,
        "description": "Task type id (immutable; see \"definitions list\")"
      },
      {
        "flags": "--depends-on <task-id>",
        "long": "--depends-on",
        "required": false,
        "description": "A Task this one waits for (repeatable)"
      },
      {
        "flags": "--content-file <path>",
        "long": "--content-file",
        "required": false,
        "description": "The first text of task.md, read from this file"
      },
      {
        "flags": "--stdin",
        "long": "--stdin",
        "required": false,
        "description": "The first text of task.md, read from standard input"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--context <kind:value>",
        "long": "--context",
        "required": false,
        "description": "A required context entry (repeatable): task-doc|spec-doc|project-doc (<id>, or <id>#<section> for one section)|path|instructions; prefix artifact: for a process artifact that may not exist yet"
      },
      {
        "flags": "--context-file <path>",
        "long": "--context-file",
        "required": false,
        "description": "YAML/JSON list of context entries (optional entries, notes); entries of --context follow"
      }
    ]
  },
  "tasks edit": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "task-id",
        "required": true,
        "variadic": false,
        "description": "Task id"
      }
    ],
    "options": [
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "The revision \"tasks list|inspect\" showed; a stale one is refused"
      },
      {
        "flags": "--title <title>",
        "long": "--title",
        "required": false,
        "description": "New title"
      },
      {
        "flags": "--depends-on <task-id>",
        "long": "--depends-on",
        "required": false,
        "description": "The complete list of dependencies (repeatable)"
      },
      {
        "flags": "--no-dependencies",
        "long": "--no-dependencies",
        "required": false,
        "description": "Remove every dependency"
      },
      {
        "flags": "--default-context",
        "long": "--default-context",
        "required": false,
        "description": "Restore the default context"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      },
      {
        "flags": "--context <kind:value>",
        "long": "--context",
        "required": false,
        "description": "A required context entry (repeatable): task-doc|spec-doc|project-doc (<id>, or <id>#<section> for one section)|path|instructions; prefix artifact: for a process artifact that may not exist yet"
      },
      {
        "flags": "--context-file <path>",
        "long": "--context-file",
        "required": false,
        "description": "YAML/JSON list of context entries (optional entries, notes); entries of --context follow"
      }
    ]
  },
  "tasks remove": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "task-id",
        "required": true,
        "variadic": false,
        "description": "Task id"
      }
    ],
    "options": [
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "The revision \"tasks list|inspect\" showed"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "tasks propose-change": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "task-id",
        "required": true,
        "variadic": false,
        "description": "The Task your step works on"
      }
    ],
    "options": [
      {
        "flags": "--expected-revision <revision>",
        "long": "--expected-revision",
        "required": true,
        "description": "The revision of task.md \"specs documents read\" showed"
      },
      {
        "flags": "--content-file <path>",
        "long": "--content-file",
        "required": false,
        "description": "The whole new text of task.md, read from this file"
      },
      {
        "flags": "--stdin",
        "long": "--stdin",
        "required": false,
        "description": "The whole new text of task.md, read from standard input"
      },
      {
        "flags": "--reason <text>",
        "long": "--reason",
        "required": false,
        "description": "Why the text has to change, for the owner"
      },
      {
        "flags": "--reason-file <path>",
        "long": "--reason-file",
        "required": false,
        "description": "The reason, read from this file"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes add": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--kind <kind>",
        "long": "--kind",
        "required": true,
        "description": "issue or idea"
      },
      {
        "flags": "--title <title>",
        "long": "--title",
        "required": true,
        "description": "A short title"
      },
      {
        "flags": "--content-file <path>",
        "long": "--content-file",
        "required": false,
        "description": "The body (Markdown), read from this file"
      },
      {
        "flags": "--stdin",
        "long": "--stdin",
        "required": false,
        "description": "The body (Markdown), read from standard input"
      },
      {
        "flags": "--target-task <task-id>",
        "long": "--target-task",
        "required": false,
        "description": "The Task the note is about, one that will still handle it: not cancelled or finished (default: the Specification)"
      },
      {
        "flags": "--decision",
        "long": "--decision",
        "required": false,
        "description": "Record it as a decision request: something only the owner may decide (always about the whole Specification)"
      },
      {
        "flags": "--recommend-return <step>",
        "long": "--recommend-return",
        "required": false,
        "description": "With --decision, an agent only: the checkpoint you recommend returning to (workflow actions: decisions.returns)"
      },
      {
        "flags": "--recommend <text>",
        "long": "--recommend",
        "required": false,
        "description": "With --decision, an agent only: what you would decide"
      },
      {
        "flags": "--because <text>",
        "long": "--because",
        "required": false,
        "description": "Why you recommend it, in one or two sentences"
      },
      {
        "flags": "--no-recommendation",
        "long": "--no-recommendation",
        "required": false,
        "description": "Say that you recommend nothing"
      },
      {
        "flags": "--request-id <id>",
        "long": "--request-id",
        "required": false,
        "description": "The owner only: a request id, so the same command again is the same note (default: a new one)"
      },
      {
        "flags": "--ref <path[:line[-endLine]]>",
        "long": "--ref",
        "required": false,
        "description": "A checkout-relative file it points at (repeatable)"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes resolve": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "note-id",
        "required": true,
        "variadic": false,
        "description": "Note id"
      }
    ],
    "options": [
      {
        "flags": "--as <resolution>",
        "long": "--as",
        "required": true,
        "description": "How it was handled"
      },
      {
        "flags": "--reason <text>",
        "long": "--reason",
        "required": false,
        "description": "Why (required)"
      },
      {
        "flags": "--reason-file <path>",
        "long": "--reason-file",
        "required": false,
        "description": "Why, read from this file (for a long reason)"
      },
      {
        "flags": "--request-id <id>",
        "long": "--request-id",
        "required": false,
        "description": "The owner only: a request id, so the same command again is the same change (default: a new one)"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "The Task created for it or updated to cover it (task-created, task-updated)"
      },
      {
        "flags": "--decision <decision-id>",
        "long": "--decision",
        "required": false,
        "description": "A decision request: the owner's decision you carried out (its id, from notes read); required for an agent once the owner decided"
      },
      {
        "flags": "--ref <path[:line[-endLine]]>",
        "long": "--ref",
        "required": false,
        "description": "A checkout-relative file of the fix (repeatable)"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes reject": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "note-id",
        "required": true,
        "variadic": false,
        "description": "Note id"
      }
    ],
    "options": [
      {
        "flags": "--reason <text>",
        "long": "--reason",
        "required": false,
        "description": "Why (required)"
      },
      {
        "flags": "--reason-file <path>",
        "long": "--reason-file",
        "required": false,
        "description": "Why, read from this file (for a long reason)"
      },
      {
        "flags": "--request-id <id>",
        "long": "--request-id",
        "required": false,
        "description": "The owner only: a request id, so the same command again is the same change (default: a new one)"
      },
      {
        "flags": "--ref <path[:line[-endLine]]>",
        "long": "--ref",
        "required": false,
        "description": "A checkout-relative file that shows why (repeatable)"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes reopen": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "note-id",
        "required": true,
        "variadic": false,
        "description": "Note id"
      }
    ],
    "options": [
      {
        "flags": "--reason <text>",
        "long": "--reason",
        "required": false,
        "description": "Why (required)"
      },
      {
        "flags": "--reason-file <path>",
        "long": "--reason-file",
        "required": false,
        "description": "Why, read from this file (for a long reason)"
      },
      {
        "flags": "--request-id <id>",
        "long": "--request-id",
        "required": false,
        "description": "The owner only: a request id, so the same command again is the same change (default: a new one)"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes edit": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "note-id",
        "required": true,
        "variadic": false,
        "description": "Note id"
      }
    ],
    "options": [
      {
        "flags": "--target-task <task-id>",
        "long": "--target-task",
        "required": false,
        "description": "The Task it is about now, one that will still handle it: not cancelled or finished"
      },
      {
        "flags": "--specification",
        "long": "--specification",
        "required": false,
        "description": "It is about the whole Specification now"
      },
      {
        "flags": "--reason <text>",
        "long": "--reason",
        "required": false,
        "description": "Why (optional)"
      },
      {
        "flags": "--request-id <id>",
        "long": "--request-id",
        "required": false,
        "description": "The owner only: a request id, so the same command again is the same change (default: a new one)"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "notes escalate": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      },
      {
        "name": "note-id",
        "required": true,
        "variadic": false,
        "description": "Note id"
      }
    ],
    "options": [
      {
        "flags": "--reason <text>",
        "long": "--reason",
        "required": false,
        "description": "Why (required)"
      },
      {
        "flags": "--reason-file <path>",
        "long": "--reason-file",
        "required": false,
        "description": "Why, read from this file (for a long reason)"
      },
      {
        "flags": "--request-id <id>",
        "long": "--request-id",
        "required": false,
        "description": "The owner only: a request id, so the same command again is the same change (default: a new one)"
      },
      {
        "flags": "--recommend-return <step>",
        "long": "--recommend-return",
        "required": false,
        "description": "The checkpoint you recommend returning to (workflow actions: decisions.returns)"
      },
      {
        "flags": "--recommend <text>",
        "long": "--recommend",
        "required": false,
        "description": "An agent only: what you would decide"
      },
      {
        "flags": "--because <text>",
        "long": "--because",
        "required": false,
        "description": "Why you recommend it, in one or two sentences"
      },
      {
        "flags": "--no-recommendation",
        "long": "--no-recommendation",
        "required": false,
        "description": "Say that you recommend nothing"
      },
      {
        "flags": "--decision <decision-id>",
        "long": "--decision",
        "required": false,
        "description": "An agent only: the decision of the owner you give back (its id, from notes read); refused when they decided again"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  },
  "workflow previous": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "The Task subject of the attempt"
      },
      {
        "flags": "--attempt <agent-attempt-id>",
        "long": "--attempt",
        "required": false,
        "description": "One of the interrupted attempts this attempt continues (default: the one just before it)"
      },
      {
        "flags": "--before <cursor>",
        "long": "--before",
        "required": false,
        "description": "The cursor of an earlier page: read the next older page"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the page as JSON"
      }
    ]
  },
  "workflow finish": {
    "arguments": [
      {
        "name": "spec-id",
        "required": true,
        "variadic": false,
        "description": "Specification UUID"
      }
    ],
    "options": [
      {
        "flags": "--step <step-id>",
        "long": "--step",
        "required": true,
        "description": "The step you worked on"
      },
      {
        "flags": "--attempt <number>",
        "long": "--attempt",
        "required": true,
        "description": "The attempt you worked on (see \"workflow actions\"); a stale one is refused"
      },
      {
        "flags": "--result <result>",
        "long": "--result",
        "required": false,
        "description": "The result the step finishes with (see \"workflow actions\")"
      },
      {
        "flags": "--feedback <text>",
        "long": "--feedback",
        "required": false,
        "description": "Feedback handed to the next step; required by some transitions"
      },
      {
        "flags": "--feedback-file <path>",
        "long": "--feedback-file",
        "required": false,
        "description": "The feedback, read from this file (for a long one); the same limits as --feedback"
      },
      {
        "flags": "--findings-file <path>",
        "long": "--findings-file",
        "required": false,
        "description": "Findings of this finish: a YAML/JSON list. A new finding has place (one line), severity (blocking or minor) and text. A change names the id of a finding and exactly one of verified, rejected, still-open (the step that raised it), addressed, disputed (any other step) or risk-accepted (the owner only) with its reason, for example [{\"id\": \"F2\", \"addressed\": \"The guard covers it now.\"}]. One bad entry refuses the finish"
      },
      {
        "flags": "--artifact <ref>",
        "long": "--artifact",
        "required": false,
        "description": "What the step hands over (repeatable): a reference kept in its result as you write it; or, inside an agent Turn, an artifact that becomes a document: <artifact-id>@<version>=<path>[:<type>]. The path is relative to the folder of the Specification or Task. A new document needs the type; leave it out to replace a registered one"
      },
      {
        "flags": "--tasks-file <path>",
        "long": "--tasks-file",
        "required": false,
        "description": "A step that produces Tasks: YAML/JSON list of the complete draft Tasks. A Task only this list creates gets just its generated task.md, which a step requiring written or accepted task.md (see \"workflow start\") refuses: an agent planner creates the draft first (tasks create --content-file) and lists it; an owner adds Tasks by hand (tasks create) and leaves them out of this list"
      },
      {
        "flags": "--task-decisions-file <path>",
        "long": "--task-decisions-file",
        "required": false,
        "description": "A Specification step: YAML/JSON list of Task status decisions, one entry per Task: taskId, status (ready, on-hold or cancelled) and an optional reason, for example [{\"taskId\": \"create-adapter\", \"status\": \"ready\", \"reason\": \"Its question is answered.\"}]. The owner confirms those an agent proposes"
      },
      {
        "flags": "--changed <path>",
        "long": "--changed",
        "required": false,
        "description": "Inside an agent Turn, optional: a file you changed outside SpecFlow, checkout-relative (repeatable); the list must equal the changed files. Without it SpecFlow takes the changed files it detects"
      },
      {
        "flags": "--no-changes",
        "long": "--no-changes",
        "required": false,
        "description": "Inside an agent Turn, optional: declare that you changed no file outside SpecFlow; refused if one changed"
      },
      {
        "flags": "--work <work>",
        "long": "--work",
        "required": false,
        "description": "Inside an agent Turn, an escalating result only: what you propose for your uncommitted work (commit as work in progress, set it aside, or discard it). Applied without the owner only when the workflow delegates it; otherwise the owner decides, starting from it. Discard is never implicit"
      },
      {
        "flags": "--task <task-id>",
        "long": "--task",
        "required": false,
        "description": "Act on this Task of the Specification instead of the Specification"
      },
      {
        "flags": "--project-root <path>",
        "long": "--project-root",
        "required": false,
        "description": "Require this verified Project Home root"
      },
      {
        "flags": "--json",
        "long": "--json",
        "required": false,
        "description": "Print the result as JSON"
      }
    ]
  }
};
