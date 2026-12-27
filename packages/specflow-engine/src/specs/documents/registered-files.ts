import type { SpecFlowEngine } from '../../application';
import { DocumentError } from '../document-rules/errors';
import { withOpenFile } from '../document-rules/verified-file';
import { analyzeOpenFile, decodeText } from './file-analysis';
import { TEXT_CONTENT_MAX_BYTES } from './limits';
import { loadDocumentContainer, type DocumentContainerRef } from './loaded-specification';
import { resolveReadOptions, type DocumentReadOptions } from './read-options';

/** The registered documents of a Specification or Task, and what their files hold when asked. */
export interface RegisteredFiles {
  readonly documents: readonly RegisteredFile[];
  /** The text of a registered file; `undefined` without a readable text there. */
  text(path: string): Promise<string | undefined>;
}
export interface RegisteredFile {
  readonly path: string;
  /** The path of the document that brought the file along, while the file belongs to it. */
  readonly broughtBy?: string;
  /** Whether somebody changed the file since it was brought along. */
  changed(): Promise<boolean>;
}

/** Read-only, no lock, no Git: the registry is read once, a file only when it is asked for. */
export async function readRegisteredFiles(
  engine: SpecFlowEngine,
  ref: DocumentContainerRef,
  options: DocumentReadOptions = {},
): Promise<RegisteredFiles> {
  const { fs } = resolveReadOptions(options);
  const { rootDir, manifest } = await loadDocumentContainer(engine, ref, fs);
  const pathOf = new Map(manifest.documents.map(({ id, path }) => [id, path]));

  async function analysisOf(path: string) {
    try {
      const outcome = await withOpenFile(fs, rootDir, path, ({ handle, stat }) =>
        analyzeOpenFile(handle, stat, path),
      );

      return outcome.state === 'opened' ? outcome.value : undefined;
    } catch (error) {
      if (error instanceof DocumentError) {
        return undefined;
      }

      throw error;
    }
  }

  return {
    documents: manifest.documents.map(({ path, origin }) => {
      const broughtBy = origin?.broughtBy === undefined ? undefined : pathOf.get(origin.broughtBy);

      return {
        path,
        ...(broughtBy !== undefined ? { broughtBy } : {}),
        changed: async () => {
          const analysis = await analysisOf(path);

          return analysis !== undefined && analysis.revision !== origin?.revision;
        },
      };
    }),
    async text(path) {
      if (!manifest.documents.some((document) => document.path === path)) {
        return undefined;
      }

      const analysis = await analysisOf(path);

      return analysis?.kind === 'text' && analysis.size <= TEXT_CONTENT_MAX_BYTES && analysis.bytes
        ? decodeText(analysis.bytes)
        : undefined;
    },
  };
}
