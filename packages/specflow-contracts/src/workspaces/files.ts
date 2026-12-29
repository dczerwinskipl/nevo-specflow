import { Type, type Static } from 'typebox';

export const WorkspaceFileKindSchema = Type.Union(
  [Type.Literal('text'), Type.Literal('image'), Type.Literal('binary')],
  {
    description:
      'Presentation kind of the workspace file: text (source, config, Markdown, logs, CSV), image (validated PNG/JPEG/WebP/GIF), or binary (no inline preview).',
  },
);
export type WorkspaceFileKind = Static<typeof WorkspaceFileKindSchema>;

export const WorkspaceFileQuerySchema = Type.Object(
  {
    path: Type.String({
      minLength: 1,
      maxLength: 4096,
      description: 'Workspace-relative or workspace-contained path of the file to read.',
    }),
  },
  { additionalProperties: false },
);
export type WorkspaceFileQuery = Static<typeof WorkspaceFileQuerySchema>;

export const WorkspaceFileRawQuerySchema = Type.Object(
  {
    path: Type.String({
      minLength: 1,
      maxLength: 4096,
      description:
        'Workspace-relative or workspace-contained path of the file to download or preview.',
    }),
    download: Type.Optional(
      Type.Union([Type.Literal('true'), Type.Literal('false')], {
        description: '`true` responds with Content-Disposition: attachment (default false).',
      }),
    ),
  },
  { additionalProperties: false },
);
export type WorkspaceFileRawQuery = Static<typeof WorkspaceFileRawQuerySchema>;

export const WorkspaceFileContentSchema = Type.Object(
  {
    relativePath: Type.String({
      minLength: 1,
      description: 'Normalized POSIX path relative to the workspace root.',
    }),
    name: Type.String({
      minLength: 1,
      description: 'Base filename.',
    }),
    kind: WorkspaceFileKindSchema,
    mediaType: Type.String({
      minLength: 1,
      description: 'Safe media type for the file.',
    }),
    size: Type.Integer({
      minimum: 0,
      description: 'File size in bytes.',
    }),
    tooLarge: Type.Boolean({
      description: 'True when the file exceeds the inline preview size limit.',
    }),
    text: Type.Optional(
      Type.String({
        description: 'UTF-8 file contents, present when kind is text and tooLarge is false.',
      }),
    ),
  },
  { additionalProperties: false },
);
export type WorkspaceFileContent = Static<typeof WorkspaceFileContentSchema>;

export const WorkspaceFileErrorCodeSchema = Type.Union(
  [
    Type.Literal('WORKSPACE_UNAVAILABLE'),
    Type.Literal('WORKSPACE_FILE_NOT_FOUND'),
    Type.Literal('WORKSPACE_FILE_ACCESS_DENIED'),
    Type.Literal('WORKSPACE_FILE_TOO_LARGE'),
    Type.Literal('WORKSPACE_FILE_INVALID_PATH'),
  ],
  {
    description: 'Closed set of workspace file access error codes.',
  },
);
export type WorkspaceFileErrorCode = Static<typeof WorkspaceFileErrorCodeSchema>;

export const WorkspaceFileErrorSchema = Type.Object(
  {
    error: Type.String(),
    code: WorkspaceFileErrorCodeSchema,
  },
  { additionalProperties: false },
);
export type WorkspaceFileError = Static<typeof WorkspaceFileErrorSchema>;
