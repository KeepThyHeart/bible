/**
 * Where stores report "a search ran" / "a feature opened" to the usage-stats module. Entry-chunk
 * safe: it imports nothing. While the module is off (no sink) every call is a no-op and nothing
 * is buffered. Only the search TYPE is ever reported, never the query.
 */
export type SearchType = 'keyword' | 'semantic' | 'strongs' | 'reference';

export interface UsageSink {
  search(type: SearchType): void;
  feature(id: string): void;
}

let sink: UsageSink | null = null;

export function setUsageSink(next: UsageSink | null): void {
  sink = next;
}

export function noteSearch(type: SearchType): void {
  sink?.search(type);
}

export function noteFeature(id: string): void {
  sink?.feature(id);
}
