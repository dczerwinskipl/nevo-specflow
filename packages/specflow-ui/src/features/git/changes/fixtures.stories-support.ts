/*
 * Story fixtures of the Changes viewer (#418): static commits with realistic unified patches, in the
 * shape the stories turn into the Runtime's manifests and patches (ChangesViewer.stories-support.tsx).
 */

/** Git's change kinds, as the commit changes manifest names them. */
export type ChangeStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';

/** The Engine's grouping of a changed path (the manifest's `kind`). */
export type ChangeKind = 'code' | 'document' | 'specflow-record';

/** What a file's diff area shows instead of (or before) lines (changes-viewer.md, "States"). */
export type FileSpecial =
  'binary' | 'rename-only' | 'mode-only' | 'submodule' | 'symlink' | 'large' | 'error';

/** One changed file of a commit's manifest. */
export interface ChangedFile {
  readonly path: string;
  readonly previousPath?: string;
  readonly status: ChangeStatus;
  readonly additions: number;
  readonly deletions: number;
  readonly kind: ChangeKind;
  readonly special?: FileSpecial;
  /** Binary sizes, mode change, submodule or symlink targets: the line the diff area shows. */
  readonly detail?: { readonly from: string; readonly to: string };
}

/** A commit the viewer opens: host identity plus manifest plus patches (by path). */
export interface CommitFixture {
  readonly sha: string;
  readonly stepTitle: string;
  readonly attempt: number;
  /** Shown where the host does not name the subject (Activity history). */
  readonly taskTitle?: string;
  readonly workInProgress?: boolean;
  readonly files: readonly ChangedFile[];
  readonly patches: Readonly<Record<string, string>>;
  /** The commit cannot be read (changes-viewer.md, "States"). */
  readonly unreadable?: 'not-found' | 'unavailable' | 'denied';
}

/* ------------------------------------------------------------------------------------------------
 * Patch building: hunk headers and +/− counts are computed from the lines, so they always agree.
 * ---------------------------------------------------------------------------------------------- */

interface Hunk {
  readonly oldStart: number;
  readonly newStart: number;
  /** Git's function context after the second `@@`. */
  readonly context?: string;
  /** Lines with their marker: ' ' context, '-' removed, '+' added. */
  readonly lines: readonly string[];
}

function hunkText({ oldStart, newStart, context, lines }: Hunk): string {
  const oldCount = lines.filter((line) => !line.startsWith('+')).length;
  const newCount = lines.filter((line) => !line.startsWith('-')).length;
  const range = (start: number, count: number) =>
    count === 1 ? `${start}` : `${count === 0 ? Math.max(start - 1, 0) : start},${count}`;

  return [
    `@@ -${range(oldStart, oldCount)} +${range(newStart, newCount)} @@${context ? ` ${context}` : ''}`,
    ...lines,
  ].join('\n');
}

function filePatch(
  path: string,
  hunks: readonly Hunk[],
  options: {
    readonly previousPath?: string;
    readonly added?: boolean;
    readonly deleted?: boolean;
  } = {},
): string {
  const from = options.previousPath ?? path;
  const header = [
    `diff --git a/${from} b/${path}`,
    ...(options.added ? ['new file mode 100644'] : []),
    ...(options.deleted ? ['deleted file mode 100644'] : []),
    ...(options.previousPath
      ? ['similarity index 88%', `rename from ${from}`, `rename to ${path}`]
      : []),
    `index 4b1d2c0..9e8f7a6${options.added || options.deleted ? '' : ' 100644'}`,
    `--- ${options.added ? '/dev/null' : `a/${from}`}`,
    `+++ ${options.deleted ? '/dev/null' : `b/${path}`}`,
  ];

  return [...header, ...hunks.map(hunkText)].join('\n') + '\n';
}

function countsOf(patch: string): { additions: number; deletions: number } {
  const body = patch.split('\n').filter((line) => !/^(\+\+\+|---) /.test(line));

  return {
    additions: body.filter((line) => line.startsWith('+')).length,
    deletions: body.filter((line) => line.startsWith('-')).length,
  };
}

/** A file whose manifest counts come from its patch. */
function changed(
  file: Omit<ChangedFile, 'additions' | 'deletions'>,
  patch: string,
  patches: Record<string, string>,
): ChangedFile {
  patches[file.path] = patch;

  return { ...file, ...countsOf(patch) };
}

/** A whole file as added (or removed) lines. */
function wholeFile(lines: readonly string[], marker: '+' | '-'): Hunk {
  return {
    oldStart: marker === '+' ? 0 : 1,
    newStart: marker === '+' ? 1 : 0,
    lines: lines.map((line) => `${marker}${line}`),
  };
}

/* ------------------------------------------------------------------------------------------------
 * 1. The three Program.cs commit (Session): 3 code files, 2 SpecFlow records.
 * ---------------------------------------------------------------------------------------------- */

const APP = 'examples/ExampleApp';
const SPEC_DIR = 'specs/active/example-app-messaging';

export const PROGRAM_SHA = '37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7';

function programCommit(): CommitFixture {
  const patches: Record<string, string> = {};
  const identity = `${APP}/NEvo.ExampleApp.Identity.Api/Program.cs`;
  const serviceA = `${APP}/NEvo.ExampleApp.ServiceA.Api/Program.cs`;
  const serviceB = `${APP}/NEvo.ExampleApp.ServiceB.Api/Program.cs`;

  const files = [
    changed(
      { path: identity, status: 'M', kind: 'code' },
      filePatch(identity, [
        {
          oldStart: 14,
          newStart: 14,
          context: 'builder.Services.AddNEvo(nevo =>',
          lines: [
            '     nevo.AddCqrs(cqrs =>',
            '     {',
            '         cqrs.AddHandlersFromAssemblyContaining<Program>();',
            '-        cqrs.AddTransactionalMessaging();',
            '-        cqrs.UseLegacyOutbox(); // TODO: remove after migration',
            '+        cqrs.AddTransactionalMessaging(options => options.UseOutbox("identity"));',
            '     });',
            '     nevo.AddIdentityServer(builder.Configuration.GetSection("Identity"));',
            ' });',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: serviceA, status: 'M', kind: 'code' },
      filePatch(serviceA, [
        {
          oldStart: 28,
          newStart: 28,
          context: 'builder.Services.AddNEvo(nevo =>',
          lines: [
            ' builder.Services.AddNEvo(nevo =>',
            ' {',
            '     nevo.AddCqrs(cqrs =>',
            '     {',
            '-        // legacy transaction configuration',
            '-        cqrs.UseTransactions(TransactionMode.PerRequest);',
            '-        cqrs.UseLegacyOutbox();',
            '+        cqrs.AddTransactionalMessaging();',
            '+        cqrs.AddMessageRetries(retries => retries.MaxAttempts = 5);',
            '     });',
            '     nevo.AddMessaging(messaging =>',
            '     {',
            '         messaging.UseRabbitMq(builder.Configuration.GetConnectionString("bus"));',
          ],
        },
        {
          oldStart: 61,
          newStart: 62,
          context: 'app.MapGroup("/orders")',
          lines: [
            ' var orders = app.MapGroup("/orders").RequireAuthorization();',
            ' orders.MapPost("/", async (PlaceOrder command, ICommandBus bus) =>',
            '-    await bus.SendAsync(command));',
            '+    Results.Accepted(value: await bus.SendAsync(command)));',
            '+orders.MapGet("/{id:guid}", (Guid id, IQueryBus bus) => bus.QueryAsync(new GetOrder(id)));',
            ' ',
            ' app.Run();',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: serviceB, status: 'M', kind: 'code' },
      filePatch(serviceB, [
        {
          oldStart: 19,
          newStart: 19,
          context: 'builder.Services.AddNEvo(nevo =>',
          lines: [
            '     nevo.AddCqrs(cqrs =>',
            '     {',
            '-        cqrs.UseTransactions(TransactionMode.PerRequest);',
            '-        cqrs.UseLegacyOutbox();',
            '+        cqrs.AddTransactionalMessaging();',
            '+        cqrs.AddMessageRetries(retries => retries.MaxAttempts = 3);',
            '+        cqrs.AddInbox(inbox => inbox.DeduplicationWindow = TimeSpan.FromHours(1));',
            '+        cqrs.AddHandlersFromAssemblyContaining<Program>();',
            '     });',
            ' });',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: `${SPEC_DIR}/.execution/tasks/t-02.yaml`, status: 'M', kind: 'specflow-record' },
      filePatch(`${SPEC_DIR}/.execution/tasks/t-02.yaml`, [
        {
          oldStart: 1,
          newStart: 1,
          lines: [
            ' task: t-02',
            '-position: implement',
            '+position: review',
            ' attempts:',
            '   - step: implement',
            '     attempt: 1',
            '-    state: active',
            '+    state: finished',
            '+    result: done',
            '+    commit: 37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: `${SPEC_DIR}/tasks/t-02/task.yaml`, status: 'M', kind: 'specflow-record' },
      filePatch(`${SPEC_DIR}/tasks/t-02/task.yaml`, [
        {
          oldStart: 1,
          newStart: 1,
          lines: [
            ' id: t-02',
            ' title: Move every service to transactional messaging',
            '-status: in-progress',
            '+status: in-review',
            ' resources:',
            '   - path: tasks/t-02/task.md',
          ],
        },
      ]),
      patches,
    ),
  ];

  return { sha: PROGRAM_SHA, stepTitle: 'Implementation', attempt: 2, files, patches };
}

/* ------------------------------------------------------------------------------------------------
 * 2. The Task history commit (Full Task, `finished-committed`: Implementation 2 of t-04).
 * ---------------------------------------------------------------------------------------------- */

/** `agentAttempt.stories-support`'s STORY_SHA: the commit the Task's history and Now name. */
export const TASK_SHA = '3f9a1c7e5b2d4a6c8e0f1b3d5a7c9e2f4b6d8a0c';
const SSO = 'specs/active/single-sign-on';

function taskCommit(): CommitFixture {
  const patches: Record<string, string> = {};
  const files = [
    changed(
      { path: 'src/auth/refresh.ts', status: 'M', kind: 'code' },
      filePatch('src/auth/refresh.ts', [
        {
          oldStart: 8,
          newStart: 8,
          context: 'export async function refreshSession(request: Request): Promise<Session> {',
          lines: [
            '   const cookie = readSessionCookie(request);',
            '   if (!cookie) {',
            "-    throw new SessionError('missing-cookie');",
            '+    return redirectToSignIn(request, { returnTo: currentUrl(request) });',
            '   }',
            ' ',
            '-  const tokens = await exchange(cookie.refreshToken);',
            '+  const state = readState(request) ?? createState({ returnTo: currentUrl(request) });',
            '+  const tokens = await exchange(cookie.refreshToken, { state });',
            '   return writeSession(tokens);',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: 'src/auth/state.ts', status: 'A', kind: 'code' },
      filePatch(
        'src/auth/state.ts',
        [
          wholeFile(
            [
              "import { randomToken } from './random';",
              '',
              '/** What the sign-in round trip must bring back: where the user was going. */',
              'export interface SignInState {',
              '  readonly nonce: string;',
              '  readonly returnTo: string;',
              '}',
              '',
              'export function createState({ returnTo }: { returnTo: string }): SignInState {',
              '  return { nonce: randomToken(16), returnTo };',
              '}',
              '',
              'export function readState(request: Request): SignInState | undefined {',
              "  const raw = new URL(request.url).searchParams.get('state');",
              '  return raw ? (JSON.parse(atob(raw)) as SignInState) : undefined;',
              '}',
            ],
            '+',
          ),
        ],
        { added: true },
      ),
      patches,
    ),
    changed(
      { path: 'src/auth/refresh.test.ts', status: 'M', kind: 'code' },
      filePatch('src/auth/refresh.test.ts', [
        {
          oldStart: 31,
          newStart: 31,
          context: "describe('refreshSession', () => {",
          lines: [
            "   it('rotates the refresh token', async () => {",
            '     await expect(refreshSession(signedIn())).resolves.toMatchObject({ rotated: true });',
            '   });',
            '+',
            "+  it('keeps the return URL when the cookie expires mid-request', async () => {",
            "+    const response = await refreshSession(expired('/orders/42'));",
            "+    expect(readState(response)?.returnTo).toBe('/orders/42');",
            '+  });',
            ' });',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: `${SSO}/tasks/t-04/screens.md`, status: 'M', kind: 'document' },
      filePatch(`${SSO}/tasks/t-04/screens.md`, [
        {
          oldStart: 12,
          newStart: 12,
          context: '## Expired session',
          lines: [
            ' When the session cookie expired, the user signs in again.',
            '-They land on the home page afterwards.',
            '+They land on the page they asked for: the return URL travels in the `state` parameter.',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: `${SSO}/tasks/t-04/task.md`, status: 'M', kind: 'document' },
      filePatch(`${SSO}/tasks/t-04/task.md`, [
        {
          oldStart: 20,
          newStart: 20,
          context: '## Acceptance',
          lines: [
            ' - [x] The token exchange endpoint answers 200 with a session cookie.',
            '-- [ ] A refresh after expiry keeps the return URL.',
            '+- [x] A refresh after expiry keeps the return URL.',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: `${SSO}/.execution/tasks/t-04.yaml`, status: 'M', kind: 'specflow-record' },
      filePatch(`${SSO}/.execution/tasks/t-04.yaml`, [
        {
          oldStart: 1,
          newStart: 1,
          lines: [
            ' task: t-04',
            '-position: implement',
            '+position: review',
            ' attempts:',
            '   - step: implement',
            '     attempt: 2',
            '-    state: active',
            '+    state: finished',
          ],
        },
      ]),
      patches,
    ),
  ];

  return {
    sha: TASK_SHA,
    stepTitle: 'Implementation',
    attempt: 2,
    taskTitle: 'Token exchange endpoint and session cookie',
    files,
    patches,
  };
}

/* ------------------------------------------------------------------------------------------------
 * 3. A 140-file commit (three Program.cs among them).
 * ---------------------------------------------------------------------------------------------- */

export const LARGE_SHA = 'a41c09e7d2b85f3c6e1a0b9d8c7f6e5d4c3b2a19';
const MODULES = [
  'Billing',
  'Catalog',
  'Customers',
  'Identity',
  'Inventory',
  'Messaging',
  'Notifications',
  'Orders',
  'Payments',
  'Pricing',
  'Reporting',
  'Search',
  'Shipping',
  'Tenancy',
] as const;
const LAYERS = [
  'Api/Program.cs',
  'Api/Endpoints.cs',
  'Application/Commands.cs',
  'Application/Queries.cs',
  'Application/Handlers.cs',
  'Domain/Aggregate.cs',
  'Domain/Events.cs',
  'Infrastructure/Outbox.cs',
  'Infrastructure/Repository.cs',
  'Tests/HandlerTests.cs',
] as const;

/** The 140 files, each path under `root` (the huge commit repeats them under 36 roots). */
function largeCommitFiles(
  root = '',
  patches: Record<string, string> = {},
  files: ChangedFile[] = [],
): { files: ChangedFile[]; patches: Record<string, string> } {
  MODULES.forEach((module, m) => {
    LAYERS.forEach((layer, l) => {
      // Only three modules keep their Program.cs in this layout; the others host in a shared Api.
      const path = `${root}src/Modules/${module}/NEvo.${module}.${layer}`;
      const isProgram = layer === 'Api/Program.cs';
      if (isProgram && !['Identity', 'Orders', 'Payments'].includes(module)) {
        const endpoints = `${root}src/Modules/${module}/NEvo.${module}.Api/Module.cs`;
        files.push(
          changed(
            { path: endpoints, status: 'M', kind: 'code' },
            filePatch(endpoints, [
              {
                oldStart: 10,
                newStart: 10,
                lines: [
                  ` public sealed class ${module}Module : IModule`,
                  ' {',
                  '-    public void Register(IServiceCollection services) => services.AddLegacyOutbox();',
                  '+    public void Register(IServiceCollection services) => services.AddTransactionalMessaging();',
                  ' }',
                ],
              },
            ]),
            patches,
          ),
        );

        return;
      }

      const removed = 1 + ((m + l) % 4);
      const added = 1 + ((m * 3 + l) % 6);
      files.push(
        changed(
          { path, status: (m + l) % 17 === 0 ? 'A' : 'M', kind: 'code' },
          filePatch(path, [
            {
              oldStart: 12 + l,
              newStart: 12 + l,
              context: `namespace NEvo.${module};`,
              lines: [
                ` // ${module} ${layer.replace('.cs', '')}`,
                ...Array.from(
                  { length: removed },
                  (_, i) => `-    services.UseLegacyOutbox(${i});`,
                ),
                ...Array.from(
                  { length: added },
                  (_, i) =>
                    `+    services.AddTransactionalMessaging(options => options.Retry(${i + 1}));`,
                ),
                ' }',
              ],
            },
          ]),
          patches,
        ),
      );
    });
  });

  return { files, patches };
}

function largeCommit(): CommitFixture {
  return { sha: LARGE_SHA, stepTitle: 'Implementation', attempt: 3, ...largeCommitFiles() };
}

/* ------------------------------------------------------------------------------------------------
 * 3b. The benchmark's commits (tools/benchmarks/changes-viewer): the 140 files under several roots,
 * 1 200 of them (a large branch) or all 5 040 under 36. Each is built on its first lookup only.
 * ---------------------------------------------------------------------------------------------- */

export const MANY_SHA = '1200c0de1a2b3c4d5e6f708192a3b4c5d6e7f809';
export const HUGE_SHA = '5040c0de1a2b3c4d5e6f708192a3b4c5d6e7f809';
const MANY_FILES = 1200;
const HUGE_FILES = 5040;

function repeatedCommit(sha: string, count: number): CommitFixture {
  const patches: Record<string, string> = {};
  const files: ChangedFile[] = [];
  for (let root = 1; files.length < count; root += 1) {
    largeCommitFiles(`services/service-${String(root).padStart(2, '0')}/`, patches, files);
  }

  return {
    sha,
    stepTitle: 'Implementation',
    attempt: 4,
    files: files.slice(0, count),
    patches,
  };
}

let many: CommitFixture | undefined;
let huge: CommitFixture | undefined;

/* ------------------------------------------------------------------------------------------------
 * 4. The states commit: one file per file state of changes-viewer.md, "States".
 * ---------------------------------------------------------------------------------------------- */

export const STATES_SHA = 'c7d3e9f1a2b4c6d8e0f1a3b5c7d9e1f3a5b7c9d1';

/** The label of each file of the states commit, for the story's state control. */
export const STATE_FILES = {
  renamed: 'docs/architecture/messaging-outbox.md',
  binary: 'assets/brand/nevo-logo.png',
  mode: 'tools/release/publish.sh',
  added: 'src/Messaging/Inbox/InboxDeduplication.cs',
  deleted: 'src/Messaging/Legacy/LegacyOutbox.cs',
  large: 'pnpm-lock.yaml',
  error: 'src/Messaging/Outbox/OutboxDispatcher.cs',
  submodule: 'vendor/nevo-contracts',
  symlink: 'config/current',
  copied: 'src/Messaging/Inbox/InboxOptions.cs',
  renamedChanged: 'src/Messaging/Outbox/TransactionalOutbox.cs',
} as const;

export type StateFile = keyof typeof STATE_FILES;

function statesCommit(): CommitFixture {
  const patches: Record<string, string> = {};
  const files: ChangedFile[] = [
    {
      path: STATE_FILES.renamed,
      previousPath: 'docs/architecture/outbox.md',
      status: 'R',
      additions: 0,
      deletions: 0,
      kind: 'document',
      special: 'rename-only',
    },
    {
      path: STATE_FILES.binary,
      status: 'M',
      additions: 0,
      deletions: 0,
      kind: 'code',
      special: 'binary',
      detail: { from: '12 KB', to: '14 KB' },
    },
    {
      path: STATE_FILES.mode,
      status: 'T',
      additions: 0,
      deletions: 0,
      kind: 'code',
      special: 'mode-only',
      detail: { from: '100644', to: '100755' },
    },
    changed(
      { path: STATE_FILES.added, status: 'A', kind: 'code' },
      filePatch(
        STATE_FILES.added,
        [
          wholeFile(
            [
              'namespace NEvo.Messaging.Inbox;',
              '',
              '/// <summary>Drops a message the inbox already handled within the window.</summary>',
              'public sealed class InboxDeduplication(IInboxStore store, TimeProvider clock)',
              '{',
              '    public async ValueTask<bool> IsDuplicateAsync(MessageId id, CancellationToken token)',
              '    {',
              '        var seen = await store.FindAsync(id, token);',
              '        return seen is not null && clock.GetUtcNow() - seen.HandledAt < store.Window;',
              '    }',
              '}',
            ],
            '+',
          ),
        ],
        { added: true },
      ),
      patches,
    ),
    changed(
      { path: STATE_FILES.deleted, status: 'D', kind: 'code' },
      filePatch(
        STATE_FILES.deleted,
        [
          wholeFile(
            [
              'namespace NEvo.Messaging.Legacy;',
              '',
              '[Obsolete("Use AddTransactionalMessaging")]',
              'public sealed class LegacyOutbox : IOutbox',
              '{',
              '    public Task EnqueueAsync(object message) => Task.CompletedTask;',
              '}',
            ],
            '-',
          ),
        ],
        { deleted: true },
      ),
      patches,
    ),
    {
      path: STATE_FILES.large,
      status: 'M',
      additions: 2630,
      deletions: 1580,
      kind: 'code',
      special: 'large',
    },
    changed(
      { path: STATE_FILES.error, status: 'M', kind: 'code', special: 'error' },
      filePatch(STATE_FILES.error, [
        {
          oldStart: 40,
          newStart: 40,
          context: 'public async Task DispatchAsync(CancellationToken token)',
          lines: [
            '         foreach (var message in batch)',
            '         {',
            '-            await bus.PublishAsync(message);',
            '+            await bus.PublishAsync(message, token);',
            '+            await store.MarkDispatchedAsync(message.Id, token);',
            '         }',
          ],
        },
      ]),
      patches,
    ),
    {
      path: STATE_FILES.submodule,
      status: 'M',
      additions: 1,
      deletions: 1,
      kind: 'code',
      special: 'submodule',
      detail: { from: 'a1b2c3d', to: 'e4f5a6b' },
    },
    {
      path: STATE_FILES.symlink,
      status: 'M',
      additions: 1,
      deletions: 1,
      kind: 'code',
      special: 'symlink',
      detail: { from: 'releases/2026.11', to: 'releases/2026.12' },
    },
    changed(
      {
        path: STATE_FILES.copied,
        previousPath: 'src/Messaging/Outbox/OutboxOptions.cs',
        status: 'C',
        kind: 'code',
      },
      filePatch(
        STATE_FILES.copied,
        [
          {
            oldStart: 1,
            newStart: 1,
            lines: [
              '-namespace NEvo.Messaging.Outbox;',
              '+namespace NEvo.Messaging.Inbox;',
              ' ',
              '-public sealed class OutboxOptions',
              '+public sealed class InboxOptions',
              ' {',
              '     public TimeSpan Window { get; set; } = TimeSpan.FromHours(1);',
              ' }',
            ],
          },
        ],
        { previousPath: 'src/Messaging/Outbox/OutboxOptions.cs' },
      ),
      patches,
    ),
    changed(
      {
        path: STATE_FILES.renamedChanged,
        previousPath: 'src/Messaging/Outbox/Outbox.cs',
        status: 'R',
        kind: 'code',
      },
      filePatch(
        STATE_FILES.renamedChanged,
        [
          {
            oldStart: 3,
            newStart: 3,
            context: 'namespace NEvo.Messaging.Outbox;',
            lines: [
              '-public sealed class Outbox(IOutboxStore store) : IOutbox',
              '+public sealed class TransactionalOutbox(IOutboxStore store, TimeProvider clock) : IOutbox',
              ' {',
              '     public Task EnqueueAsync(object message, CancellationToken token) =>',
              '-        store.AddAsync(message, token);',
              '+        store.AddAsync(message, clock.GetUtcNow(), token);',
              ' }',
            ],
          },
        ],
        { previousPath: 'src/Messaging/Outbox/Outbox.cs' },
      ),
      patches,
    ),
  ];

  return { sha: STATES_SHA, stepTitle: 'Implementation', attempt: 2, files, patches };
}

/** The large file's patch, built only when the user asks for it (Load diff). */
export function largeLockfilePatch(): string {
  const lines: string[] = [];
  for (let index = 0; index < 1580; index += 1) {
    lines.push(`-  /@nevo/pkg-${index}@1.${index % 40}.0:`);
    lines.push(`+  /@nevo/pkg-${index}@1.${(index % 40) + 1}.0:`);
  }

  for (let index = 0; index < 1050; index += 1) {
    lines.push(`+  /@nevo/new-${index}@0.1.${index % 9}:`);
  }

  return filePatch(STATE_FILES.large, [
    { oldStart: 1, newStart: 1, context: 'packages:', lines: [' lockfileVersion: 9.0', ...lines] },
  ]);
}

/* ------------------------------------------------------------------------------------------------
 * 5. Commit-level states: not in the repository, unavailable, denied, empty, only records.
 * ---------------------------------------------------------------------------------------------- */

export const NOT_FOUND_SHA = 'deadbe1f00112233445566778899aabbccddeeff';
export const UNAVAILABLE_SHA = 'feedc0de00112233445566778899aabbccddeeff';
export const DENIED_SHA = 'bead5eed00112233445566778899aabbccddeeff';
export const EMPTY_SHA = 'e0e0e0e100112233445566778899aabbccddeeff';
export const RECORDS_SHA = '5ecf1e0500112233445566778899aabbccddeeff';

function recordsOnlyCommit(): CommitFixture {
  const patches: Record<string, string> = {};
  const record = `${SPEC_DIR}/.execution/specification.yaml`;
  const files = [
    changed(
      { path: record, status: 'M', kind: 'specflow-record' },
      filePatch(record, [
        {
          oldStart: 3,
          newStart: 3,
          lines: [
            ' workflow: standard-spec',
            '-position: breakdown',
            '+position: review-breakdown',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: `${SPEC_DIR}/tasks/index.yaml`, status: 'M', kind: 'specflow-record' },
      filePatch(`${SPEC_DIR}/tasks/index.yaml`, [
        {
          oldStart: 1,
          newStart: 1,
          lines: [' tasks:', '   - id: t-01', '   - id: t-02', '+  - id: t-03'],
        },
      ]),
      patches,
    ),
  ];

  return { sha: RECORDS_SHA, stepTitle: 'Breakdown', attempt: 1, files, patches };
}

/* ------------------------------------------------------------------------------------------------
 * 6. Phone stress: long paths, a 120-character step title, work in progress, a 20 000-char line.
 * ---------------------------------------------------------------------------------------------- */

export const STRESS_SHA = '9b8a7c6d5e4f30211a2b3c4d5e6f708192a3b4c5';
const LONG_FOLDERS = [
  'enterprise-integration-platform-services',
  'customer-facing-notification-gateways-v2',
  'asynchronous-message-processing-pipeline',
  'transactional-outbox-and-inbox-adapters',
  'distributed-tracing-and-telemetry-hooks',
  'configuration-and-feature-flag-providers',
  'cross-cutting-resilience-policies-shared',
  'generated-client-contracts-for-partners',
];
export const STRESS_TITLE =
  'Implementacja transakcyjnego wysyłania wiadomości we wszystkich usługach przykładowej aplikacji wraz z migracją outboxa';

function stressCommit(): CommitFixture {
  const program = programCommit();
  const patches: Record<string, string> = {};
  const deep = `${LONG_FOLDERS.join('/')}/MessagingPipelineConfiguration.cs`;
  const minified = 'dist/notification-gateway/bundle.min.js';
  const minifiedLine = Array.from(
    { length: 400 },
    (_, index) => `function n${index}(e){return e.map(function(t){return t*${index}})}`,
  )
    .join(';')
    .padEnd(20000, ';');
  const files = [
    changed(
      { path: deep, status: 'M', kind: 'code' },
      filePatch(deep, [
        {
          oldStart: 5,
          newStart: 5,
          context: 'public static class MessagingPipelineConfiguration',
          lines: [
            '     public static IServiceCollection AddPipeline(this IServiceCollection services)',
            '     {',
            '-        return services.AddLegacyOutbox().AddRetries(3);',
            '+        return services.AddTransactionalMessaging(options => options.UseOutbox("pipeline")).AddRetries(5);',
            '     }',
          ],
        },
      ]),
      patches,
    ),
    changed(
      { path: minified, status: 'M', kind: 'code' },
      filePatch(minified, [
        {
          oldStart: 1,
          newStart: 1,
          lines: [`-${minifiedLine.slice(0, 19990)}`, `+${minifiedLine}`],
        },
      ]),
      patches,
    ),
    ...program.files.slice(0, 3),
  ];
  for (const file of program.files.slice(0, 3)) {
    patches[file.path] = program.patches[file.path]!;
  }

  return {
    sha: STRESS_SHA,
    stepTitle: STRESS_TITLE,
    attempt: 1,
    workInProgress: true,
    files,
    patches,
  };
}

/* ------------------------------------------------------------------------------------------------ */

const commits: Record<string, CommitFixture> = {};
for (const commit of [
  programCommit(),
  taskCommit(),
  largeCommit(),
  statesCommit(),
  recordsOnlyCommit(),
  stressCommit(),
  { sha: EMPTY_SHA, stepTitle: 'Implementation', attempt: 1, files: [], patches: {} },
  {
    sha: NOT_FOUND_SHA,
    stepTitle: 'Implementation',
    attempt: 1,
    files: [],
    patches: {},
    unreadable: 'not-found' as const,
  },
  {
    sha: UNAVAILABLE_SHA,
    stepTitle: 'Implementation',
    attempt: 1,
    files: [],
    patches: {},
    unreadable: 'unavailable' as const,
  },
  {
    sha: DENIED_SHA,
    stepTitle: 'Implementation',
    attempt: 1,
    files: [],
    patches: {},
    unreadable: 'denied' as const,
  },
]) {
  commits[commit.sha] = commit;
}

/** A commit by its full or abbreviated sha. */
export function commitFixture(sha: string): CommitFixture | undefined {
  if (sha.length >= 7 && HUGE_SHA.startsWith(sha)) {
    huge ??= repeatedCommit(HUGE_SHA, HUGE_FILES);

    return huge;
  }

  if (sha.length >= 7 && MANY_SHA.startsWith(sha)) {
    many ??= repeatedCommit(MANY_SHA, MANY_FILES);

    return many;
  }

  return Object.values(commits).find((commit) => commit.sha.startsWith(sha));
}
