/**
 * The few filesystem operations {@link SidecarFts5Provider} needs, behind an
 * interface so the provider has no `fs`/`path` import and can be bundled for
 * the browser/phone build. The Node implementation is `nodeIndexFs.ts`; a
 * browser one (OPFS) is later phone work. See r2 design section 3.
 */

/** What `stat` reports; `null` from `stat` means the path does not exist. */
export interface IndexFileStat {
  isFile: boolean;
  isDirectory: boolean;
  /** Last-modified time, ms since the epoch (may be fractional). */
  mtimeMs: number;
}

export interface IIndexFileSystem {
  /** Entry names (not full paths) in `dir`. Throws if `dir` cannot be read. */
  list(dir: string): string[];
  /** Stat `path`, or `null` if it does not exist (or cannot be statted). */
  stat(path: string): IndexFileStat | null;
  exists(path: string): boolean;
  /** Delete a file if present; a file already gone is a success. May throw on a real failure. */
  remove(path: string): void;
  /** Rename within one directory; must be atomic where the platform allows. */
  rename(from: string, to: string): void;
  /** Whether `dir` can be written to. */
  canWrite(dir: string): boolean;
  /** Join path segments with the platform separator. */
  join(...parts: string[]): string;
}
