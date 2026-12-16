import { describe, it, expect } from 'vitest';
import { updatedModuleAbbreviations } from './installedSlice';

const mod = (over: Record<string, unknown>) =>
  ({ module_id: 1, module_type: 'bible', abbreviation: 'KJV', version: '1.0', user_hidden: false, module_uuid: 'u1', ...over }) as never;

describe('updatedModuleAbbreviations', () => {
  it('flags a changed version or module id, matched by uuid', () => {
    expect(updatedModuleAbbreviations([mod({})], [mod({ module_id: 9, version: '1.1' })])).toEqual(['KJV']);
    expect(updatedModuleAbbreviations([mod({})], [mod({ module_id: 9 })])).toEqual(['KJV']);
  });
  it('ignores installs, uninstalls, hides and unchanged modules', () => {
    expect(updatedModuleAbbreviations([], [mod({})])).toEqual([]);
    expect(updatedModuleAbbreviations([mod({})], [])).toEqual([]);
    expect(updatedModuleAbbreviations([mod({})], [mod({ user_hidden: true })])).toEqual([]);
    expect(updatedModuleAbbreviations([mod({})], [mod({})])).toEqual([]);
  });
  it('falls back to abbreviation without a uuid', () => {
    const noUuid = (o: Record<string, unknown>) => mod({ module_uuid: undefined, ...o });
    expect(updatedModuleAbbreviations([noUuid({})], [noUuid({ version: '2' })])).toEqual(['KJV']);
  });
});
