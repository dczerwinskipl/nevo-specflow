import {
  COMMIT_PATCHES_BATCH_MAX,
  type CommitChangedFile,
} from '@nevo/specflow-contracts/documents';

export interface BackgroundPreloadDeps {
  /** The file was never read: no answer, no failure, no read in flight. */
  readonly unread: (file: CommitChangedFile) => boolean;
  /** Reads the file; settles (never rejects) once its read, retries included, ended. */
  readonly read: (file: CommitChangedFile) => Promise<void>;
}

/**
 * The background preload of the expanded cards nobody asked for yet, in list order: one chunk of
 * up to 15 files at a time, the next chunk chosen only after the previous one settled, from the
 * files still unread then. So an explicit request, which reads at once, always leaves ahead of the
 * next background chunk; and a new set of wanted files is taken up by the running loop, never
 * restarting it.
 *
 * The owner (one per list) starts it while it is shown and stops it when it is not. The background
 * never reads a file that failed again; its card does when it is mounted again (expanded again)
 * and comes near the viewport, and its Retry does at once.
 */
export class BackgroundPreload {
  private wanted: readonly CommitChangedFile[] = [];
  /** Files before it were already taken, or not unread when the scan passed them. */
  private cursor = 0;
  private running = false;
  private started = false;

  constructor(private readonly deps: BackgroundPreloadDeps) {}

  start(): void {
    this.started = true;
    this.kick();
  }

  /** Stops after the chunk in flight, whose reads still land in the cache. */
  stop(): void {
    this.started = false;
  }

  /** The files to preload, in list order. A new set is scanned from its start. */
  update(wanted: readonly CommitChangedFile[]): void {
    this.wanted = wanted;
    this.cursor = 0;
    this.kick();
  }

  private kick() {
    if (this.running || !this.started) {
      return;
    }

    this.running = true;
    void this.run();
  }

  private async run() {
    try {
      for (let chunk = this.take(); chunk.length > 0; chunk = this.take()) {
        await Promise.all(chunk.map((file) => this.deps.read(file)));
      }
    } finally {
      this.running = false;
    }
  }

  /** The next chunk, from the cursor on: the scan never revisits a file of the same set. */
  private take(): CommitChangedFile[] {
    const chunk: CommitChangedFile[] = [];
    if (!this.started) {
      return chunk;
    }

    while (this.cursor < this.wanted.length && chunk.length < COMMIT_PATCHES_BATCH_MAX) {
      const file = this.wanted[this.cursor];
      this.cursor += 1;
      if (file && this.deps.unread(file)) {
        chunk.push(file);
      }
    }

    return chunk;
  }
}
