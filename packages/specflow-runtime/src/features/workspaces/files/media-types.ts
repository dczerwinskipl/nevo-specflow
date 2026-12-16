import { extname } from 'node:path';
import type { WorkspaceFileKind } from '@nevo/specflow-contracts/workspaces';

const IMAGE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const TEXT_MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.mts': 'text/typescript',
  '.cts': 'text/typescript',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.cs': 'text/x-csharp',
  '.py': 'text/x-python',
  '.rb': 'text/x-ruby',
  '.go': 'text/x-go',
  '.rs': 'text/x-rust',
  '.java': 'text/x-java',
  '.kt': 'text/x-kotlin',
  '.swift': 'text/x-swift',
  '.c': 'text/x-c',
  '.h': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.hpp': 'text/x-c++',
  '.php': 'text/x-php',
  '.sh': 'text/x-shellscript',
  '.bash': 'text/x-shellscript',
  '.zsh': 'text/x-shellscript',
  '.ps1': 'text/x-powershell',
  '.sql': 'text/x-sql',
  '.css': 'text/css',
  '.scss': 'text/x-scss',
  '.less': 'text/x-less',
  '.json': 'application/json',
  '.jsonc': 'application/json',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.xml': 'application/xml',
  '.md': 'text/markdown',
  '.mdx': 'text/markdown',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  // HTML and SVG are presented as source code only for inline viewing; never rendered/executed.
  '.html': 'text/plain',
  '.htm': 'text/plain',
  '.svg': 'text/plain',
  '.toml': 'text/plain',
  '.ini': 'text/plain',
  '.cfg': 'text/plain',
  '.conf': 'text/plain',
  '.editorconfig': 'text/plain',
  '.gitignore': 'text/plain',
  '.nevoignore': 'text/plain',
};

const KNOWN_TEXT_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'readme',
  'license',
  'changelog',
  '.gitignore',
  '.nevoignore',
  '.editorconfig',
  '.prettierrc',
  '.eslintrc',
]);

const KNOWN_BINARY_EXTENSIONS = new Set([
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.rar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.wasm',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.mp3',
  '.mp4',
  '.webm',
  '.mov',
  '.avi',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.sqlite',
  '.db',
]);

export function classifyFileByName(fileName: string): {
  kind: WorkspaceFileKind;
  mediaType: string;
  extension: string;
} {
  const lowerName = fileName.toLowerCase();
  const extension = extname(lowerName);

  const imageType = IMAGE_MEDIA_TYPES[extension];
  if (imageType) {
    return { kind: 'image', mediaType: imageType, extension };
  }

  const textType = TEXT_MEDIA_TYPES[extension];
  if (textType) {
    return { kind: 'text', mediaType: textType, extension };
  }

  if (KNOWN_TEXT_FILENAMES.has(lowerName)) {
    return { kind: 'text', mediaType: 'text/plain', extension };
  }

  if (KNOWN_BINARY_EXTENSIONS.has(extension)) {
    return { kind: 'binary', mediaType: 'application/octet-stream', extension };
  }

  // Unknown extension: resolved by inspecting leading bytes for NUL / UTF-8 validity.
  return { kind: 'binary', mediaType: 'application/octet-stream', extension };
}

export function isLikelyUtf8Text(sample: Buffer): boolean {
  if (sample.includes(0)) {
    return false;
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    decoder.decode(sample);

    return true;
  } catch {
    return false;
  }
}

export function validateImageMagicBytes(header: Buffer, extension: string): boolean {
  switch (extension) {
    case '.png':
      return (
        header.length >= 8 &&
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47 &&
        header[4] === 0x0d &&
        header[5] === 0x0a &&
        header[6] === 0x1a &&
        header[7] === 0x0a
      );
    case '.jpg':
    case '.jpeg':
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    case '.gif': {
      if (header.length < 6) {
        return false;
      }

      const sig = header.subarray(0, 6).toString('ascii');

      return sig === 'GIF87a' || sig === 'GIF89a';
    }

    case '.webp':
      return (
        header.length >= 12 &&
        header.subarray(0, 4).toString('ascii') === 'RIFF' &&
        header.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}
