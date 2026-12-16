/** Same method names and arguments as T, but results are returned directly instead of as Promises. */
export type SyncOf<T> = {
  // Homomorphic, so optional members stay optional; NonNullable lets optional methods map too.
  [K in keyof T]: NonNullable<T[K]> extends (...a: infer A) => Promise<infer R> ? (...a: A) => R : T[K];
};

/** A sync service seen from another thread: every method returns a Promise. Non-methods are dropped. */
export type Remote<T> = {
  [K in keyof T as T[K] extends (...a: never[]) => unknown ? K : never]: T[K] extends (
    ...a: infer A
  ) => infer R
    ? (...a: A) => Promise<Awaited<R>>
    : never;
};
