/** What `codex-cli 0.167.0-alpha.3.2` sends when the project has its own `.codex` folder. */
export const projectFolder = {
  /** Sent once, after the answer to `initialize`. */
  notice: {
    method: 'configWarning',
    params: {
      summary:
        'Project-local config, hooks, and exec policies are disabled in the following folders until the project is trusted, but skills still load.\n    1. C:\\project\\.codex\n       C:\\project is marked as untrusted in the effective configuration.\n',
      details: null,
    },
  },
  /** The layers of `config/read`. */
  layers: [
    { name: { type: 'sessionFlags' }, version: '1', config: {}, disabledReason: null },
    {
      name: { type: 'project', dotCodexFolder: 'C:\\project\\.codex' },
      version: '1',
      config: {},
      disabledReason: 'C:\\project is marked as untrusted in the effective configuration.',
    },
  ],
};
