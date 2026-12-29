import { currentClientRead } from './client-read';
import { GitCapabilityError } from './errors';
import { onGitProcessEnd, spawnLocalGit, terminateGitProcessTree } from './process-shared';
import { spawnFailureReason } from './process';

const TIMEOUT_MS = 30000;

/**
 * The bytes of one blob, exactly as Git stores it (`git cat-file blob <oid>`, no filters): the
 * read-only reader for content that must come back byte for byte (a snapshot's raw file). Fails when
 * the blob is larger than `maxBytes`, when Git does not know it, or on a timeout. Not started for a
 * client that left (`runClientRead`).
 */
export async function readGitBlob(cwd: string, oid: string, maxBytes: number): Promise<Buffer> {
  currentClientRead()?.throwIfLeft();

  return new Promise((resolve, reject) => {
    const child = spawnLocalGit(cwd, ['cat-file', 'blob', oid]);
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let done = false;
    const fail = (error: GitCapabilityError): void => {
      if (done) {
        return;
      }

      done = true;
      clearTimeout(timeout);
      terminateGitProcessTree(child, 'SIGKILL');
      reject(error);
    };

    const timeout = setTimeout(
      () => fail(new GitCapabilityError('GIT_UNAVAILABLE', 'Git command timed out.', 'timeout')),
      TIMEOUT_MS,
    );
    timeout.unref();
    child.stdout.on('data', (data: Buffer) => {
      size += data.byteLength;
      if (size > maxBytes) {
        fail(new GitCapabilityError('GIT_OPERATION_FAILED', 'The blob is larger than allowed.'));

        return;
      }

      chunks.push(data);
    });
    child.stderr.on('data', (data: Buffer) => {
      stderr = (stderr + data.toString('utf8')).slice(0, 4000);
    });
    child.on('error', (error) =>
      fail(
        new GitCapabilityError(
          'GIT_UNAVAILABLE',
          'Git could not be started.',
          spawnFailureReason(error),
        ),
      ),
    );
    onGitProcessEnd(child, 1000, (code) => {
      if (done) {
        return;
      }

      done = true;
      clearTimeout(timeout);
      if (code !== 0) {
        reject(
          new GitCapabilityError(
            'GIT_OPERATION_FAILED',
            `Git could not read the blob ${oid}: ${stderr.trim()}`.trim(),
          ),
        );

        return;
      }

      resolve(Buffer.concat(chunks));
    });
  });
}
