import { afterEach, describe, expect, it } from 'vitest';
import { setReferenceNumberingForTests } from '../../../../../utils/referenceNumbering';
import { buildCommandContext } from '../commandContext';
import { parseCommand } from '../command';

describe('buildCommandContext numbering', () => {
  afterEach(() => setReferenceNumberingForTests(null));

  it('synodal: a typed passage is converted to KJV and its label is exact display ranges (no "50:5-5")', () => {
    setReferenceNumberingForTests('synodal');
    const ctx = buildCommandContext({ modules: [] });
    const cmd = parseCommand('Psalms 50:1', ctx);
    expect(cmd).toMatchObject({ type: 'passage', book: 19, chapter: 51, verseStart: 1 });
    expect(ctx.formatRef(19, 51, 1, 3)).toMatch(/50:3-5$/);
    expect(ctx.formatRef(19, 51, 3, 3)).toMatch(/50:5$/);
  });

  it('kjv: label unchanged', () => {
    setReferenceNumberingForTests('kjv');
    const ctx = buildCommandContext({ modules: [] });
    expect(parseCommand('Psalms 23:1', ctx)).toMatchObject({ chapter: 23, verseStart: 1 });
    expect(ctx.formatRef(19, 23, 1, 3)).toMatch(/23:1–3$/);
  });

  it('synodal: a whole-chapter label uses display numbers (KJV Ps 23 is "22")', () => {
    setReferenceNumberingForTests('synodal');
    const ctx = buildCommandContext({ modules: [] });
    expect(ctx.formatRef(19, 23)).toMatch(/22$/);
    expect(ctx.formatRef(19, 23)).not.toMatch(/23$/);
    setReferenceNumberingForTests('kjv');
    expect(buildCommandContext({ modules: [] }).formatRef(19, 23)).toMatch(/23$/);
  });
});
