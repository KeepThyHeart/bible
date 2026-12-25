/**
 * Node implementation of {@link IIndexFileSystem}.
 *
 * `fs`/`path` are resolved lazily through `process.getBuiltinModule`, not
 * imported, so this file (and anything that imports it) stays free of Node
 * builtin imports for bundlers: nothing is touched until a method is called,
 * which only happens on Node.
 */
import type { IIndexFileSystem, IndexFileStat } from './IIndexFileSystem';

type NodeFs = typeof import('node:fs');
type NodePath = typeof import('node:path');

function builtin<T>(name: string): T {
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const mod = proc?.getBuiltinModule?.(name);
  if (!mod) {
    throw new Error(`The Node filesystem is not available here (${name}); supply an IIndexFileSystem.`);
  }
  return mod as T;
}

export class NodeIndexFileSystem implements IIndexFileSystem {
  private fsMod: NodeFs | null = null;
  private pathMod: NodePath | null = null;

  private get fs(): NodeFs {
    return (this.fsMod ??= builtin<NodeFs>('node:fs'));
  }

  private get path(): NodePath {
    return (this.pathMod ??= builtin<NodePath>('node:path'));
  }

  list(dir: string): string[] {
    return this.fs.readdirSync(dir);
  }

  stat(p: string): IndexFileStat | null {
    try {
      const s = this.fs.statSync(p);
      return { isFile: s.isFile(), isDirectory: s.isDirectory(), mtimeMs: s.mtimeMs };
    } catch {
      return null;
    }
  }

  exists(p: string): boolean {
    return this.stat(p) !== null;
  }

  remove(p: string): void {
    this.fs.rmSync(p, { force: true });
  }

  rename(from: string, to: string): void {
    this.fs.renameSync(from, to);
  }

  canWrite(dir: string): boolean {
    try {
      this.fs.accessSync(dir, this.fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  join(...parts: string[]): string {
    return this.path.join(...parts);
  }
}

let shared: NodeIndexFileSystem | null = null;

/** The process-wide Node implementation (the default when none is injected). */
export function nodeIndexFs(): IIndexFileSystem {
  return (shared ??= new NodeIndexFileSystem());
}
