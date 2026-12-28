import type { Maker } from './maker';
/** Two verses are alike when over half of their content words are shared. */
export const alikeIn = (m: Maker, a: string, b: string): boolean => m.lx.alike(a, b);
