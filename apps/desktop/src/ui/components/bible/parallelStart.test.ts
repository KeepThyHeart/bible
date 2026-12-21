import { describe, it, expect } from 'vitest';
import { parallelStart } from './parallelStart';

const INSTALLED = ['KJV', 'ASV', 'WEB', 'YLT', 'DBY'];

describe('parallelStart', () => {
  it('first time ever: the picker, on the current version alone', () => {
    expect(parallelStart('KJV', [], [], INSTALLED)).toEqual({ direct: false, versions: ['KJV'] });
  });

  it('a pane that has compared before goes straight back to it', () => {
    expect(parallelStart('KJV', ['KJV', 'YLT'], ['ASV', 'WEB'], INSTALLED)).toEqual({ direct: true, versions: ['KJV', 'YLT'] });
  });

  it('a new pane: the picker, on the last comparison made anywhere', () => {
    expect(parallelStart('KJV', [], ['KJV', 'WEB', 'YLT'], INSTALLED)).toEqual({ direct: false, versions: ['KJV', 'WEB', 'YLT'] });
  });

  it('puts the current version first when the last comparison did not include it, keeping four at most', () => {
    expect(parallelStart('DBY', [], ['KJV', 'ASV', 'WEB', 'YLT'], INSTALLED)).toEqual({ direct: false, versions: ['DBY', 'KJV', 'ASV', 'WEB'] });
  });

  it('drops versions that are no longer installed', () => {
    expect(parallelStart('KJV', ['KJV', 'ESV'], ['ESV', 'WEB'], INSTALLED)).toEqual({ direct: false, versions: ['KJV', 'WEB'] });
  });
});
