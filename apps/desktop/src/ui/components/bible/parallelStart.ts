/**
 * Where Parallel view starts when the reader turns it on.
 *
 * - The pane has compared before (and those versions are still installed): straight back to that
 *   comparison, no picker. "Change versions" in the view changes it.
 * - Otherwise the picker opens on the last comparison made in any pane, with this pane's own
 *   translation first if it was not part of it; or on this pane's translation alone the first time.
 */
export function parallelStart(
  current: string,
  paneVersions: readonly string[],
  lastVersions: readonly string[],
  installed: readonly string[],
): { direct: boolean; versions: string[] } {
  const usable = (list: readonly string[]) => list.filter((v, i) => installed.includes(v) && list.indexOf(v) === i);
  const pane = usable(paneVersions);
  if (pane.length >= 2) return { direct: true, versions: pane.slice(0, 4) };
  const last = usable(lastVersions);
  const versions = last.includes(current) ? last : [current, ...last];
  return { direct: false, versions: versions.slice(0, 4) };
}
