import { describe, expect, it } from 'vitest';

import { INITIAL_NAV, isRoot, navReduce, sameScreen, sameView } from '../src/ui/state';
import type { Flow, NavAction, NavState } from '../src/ui/state';

const run = (actions: NavAction[], from: NavState = INITIAL_NAV): NavState => actions.reduce(navReduce, from);
const started = (id: string, flow: Flow = { kind: 'verse', passageId: 1 }): NavAction => ({
  type: 'sessionStarted', sessionId: id, passageId: 1, rung: 'blanks', flow,
});
const home = { name: 'home' };
const list = (id: number) => ({ name: 'list', id });

describe('navReduce: Home, list pages and opened screens', () => {
  it('starts on Home', () => {
    expect(INITIAL_NAV.view).toEqual(home);
    expect(INITIAL_NAV.returnTo).toEqual(home);
  });

  it('goHome and goList set the view and returnTo to themselves', () => {
    const l = run([{ type: 'goList', id: 7 }]);
    expect(l.view).toEqual(list(7));
    expect(l.returnTo).toEqual(list(7));
    const h = run([{ type: 'goHome' }], l);
    expect(h.view).toEqual(home);
    expect(h.returnTo).toEqual(home);
  });

  it('highlight is on the view but not in returnTo', () => {
    const l = run([{ type: 'goList', id: 2, highlight: 9 }]);
    expect(l.view).toEqual({ name: 'list', id: 2, highlight: 9 });
    expect(l.returnTo).toEqual(list(2));
    expect(run([{ type: 'goHome', highlight: 4 }]).view).toEqual({ name: 'home', highlight: 4 });
  });

  it('cards return to Home, even from a list page', () => {
    const s = run([{ type: 'goList', id: 3 }, { type: 'goCard' }]);
    expect(s.view).toEqual({ name: 'card' });
    expect(s.returnTo).toEqual(list(3));
    const h = run([{ type: 'goCard' }]);
    expect(h.returnTo).toEqual(home);
  });

  it('a verse page returns to its origin: Home or the list page', () => {
    const fromHome = run([{ type: 'goVerse', passageId: 3 }]);
    expect(fromHome.view).toEqual({ name: 'verse', passageId: 3 });
    expect(fromHome.returnTo).toEqual(home);
    expect(navReduce(fromHome, { type: 'leaveVerse' }).view).toEqual(home);

    const s = run([{ type: 'goList', id: 7, highlight: 1 }, { type: 'goVerse', passageId: 3 }]);
    expect(s.returnTo).toEqual(list(7));
    const back = navReduce(s, { type: 'leaveVerse' });
    expect(back.view).toEqual(list(7));
    expect(back.returnTo).toEqual(list(7));
  });

  it('a verse opened from another verse page keeps the first origin', () => {
    const s = run([{ type: 'goList', id: 7 }, { type: 'goVerse', passageId: 3 }, { type: 'goVerse', passageId: 4 }]);
    expect(s.view).toEqual({ name: 'verse', passageId: 4 });
    expect(s.returnTo).toEqual(list(7));
  });

  it('a verse opened from a transient screen falls back to Home', () => {
    const s = run([{ type: 'goCard' }, { type: 'goVerse', passageId: 3 }]);
    expect(s.returnTo).toEqual(home);
  });

  it('leaveVerse off a verse page changes nothing', () => {
    expect(navReduce(INITIAL_NAV, { type: 'leaveVerse' })).toBe(INITIAL_NAV);
  });
});

describe('navReduce: starter sets', () => {
  it('goes back to where it was opened from, keeping the origin while previewing', () => {
    let s = run([{ type: 'goList', id: 5 }, { type: 'goStarters' }]);
    expect(s.view).toEqual({ name: 'starters', key: null });
    s = navReduce(s, { type: 'goStarters', key: 'psalm-23' });
    expect(s.view).toEqual({ name: 'starters', key: 'psalm-23' });
    expect(s.returnTo).toEqual(list(5));
    s = navReduce(s, { type: 'leaveStarters' });
    expect(s.view).toEqual(list(5));
  });

  it('from Home, it returns to Home', () => {
    const s = run([{ type: 'goStarters' }]);
    expect(navReduce(s, { type: 'leaveStarters' }).view).toEqual(home);
  });

  it('a verse opened from the starter sets returns to their origin', () => {
    const s = run([{ type: 'goList', id: 5 }, { type: 'goStarters' }, { type: 'goVerse', passageId: 2 }]);
    expect(s.returnTo).toEqual(list(5));
  });

  it('leaveStarters elsewhere changes nothing', () => {
    expect(navReduce(INITIAL_NAV, { type: 'leaveStarters' })).toBe(INITIAL_NAV);
  });
});

describe('navReduce: sessions', () => {
  it.each([
    ['home', [] as NavAction[], { name: 'home' }],
    ['list', [{ type: 'goList', id: 2 }] as NavAction[], { name: 'list', id: 2 }],
    ['verse', [{ type: 'goList', id: 2 }, { type: 'goVerse', passageId: 4 }] as NavAction[], { name: 'verse', passageId: 4 }],
  ])('a session from %s returns there', (_n, pre, view) => {
    let s = run([...pre, started('s1')]);
    expect(s.view).toEqual({ name: 'practice', sessionId: 's1' });
    s = navReduce(s, { type: 'sessionEnded' });
    expect(s.view).toMatchObject(view);
  });

  it('a session from the cards returns to Home', () => {
    const s = run([{ type: 'goCard' }, started('s1'), { type: 'sessionEnded' }]);
    expect(s.view).toEqual(home);
  });

  it('Again / Continue keep the original return target and replace the flow', () => {
    const f2: Flow = { kind: 'today', skipped: [1] };
    let s = run([{ type: 'goVerse', passageId: 4 }, started('s1'), started('s2', f2)]);
    expect(s.flow).toEqual(f2);
    s = navReduce(s, { type: 'sessionEnded' });
    expect(s.view).toEqual({ name: 'verse', passageId: 4 });
  });

  it('Stop for today goes back to where practice started', () => {
    const s = run([{ type: 'goList', id: 2 }, started('s1'), { type: 'stopForToday' }]);
    expect(s.view).toEqual(list(2));
    expect(s.returnTo).toEqual(list(2));
  });

  it('goHome / goList during a session leave it', () => {
    const s = run([{ type: 'goList', id: 2 }, started('s1'), { type: 'goHome' }]);
    expect(s.view).toEqual(home);
    expect(run([started('s1'), { type: 'goList', id: 3 }]).view).toEqual(list(3));
  });

  it('sessionEnded and stopForToday outside practice change nothing', () => {
    expect(navReduce(INITIAL_NAV, { type: 'sessionEnded' })).toBe(INITIAL_NAV);
    expect(navReduce(INITIAL_NAV, { type: 'stopForToday' })).toBe(INITIAL_NAV);
  });
});

describe('navReduce: recite and removal', () => {
  it('recite returns to the launching screen; from the cards, to Home', () => {
    let s = run([{ type: 'goVerse', passageId: 4 }, { type: 'reciteStarted', reciteId: 'a', mode: 'tap' }, { type: 'reciteEnded' }]);
    expect(s.view).toEqual({ name: 'verse', passageId: 4 });
    s = run([{ type: 'goList', id: 2 }, { type: 'reciteStarted', reciteId: 'a', mode: 'tap' }, { type: 'reciteEnded' }]);
    expect(s.view).toEqual(list(2));
    s = run([{ type: 'goCard' }, { type: 'reciteStarted', reciteId: 'a', mode: 'tap' }, { type: 'reciteEnded' }]);
    expect(s.view).toEqual(home);
  });

  it('a second recite keeps the return target', () => {
    const s = run([
      { type: 'reciteStarted', reciteId: 'a', mode: 'handsfree' },
      { type: 'reciteStarted', reciteId: 'b', mode: 'handsfree' },
      { type: 'reciteEnded' },
    ]);
    expect(s.view).toEqual(home);
  });

  it('removing the verse on screen goes back where it was opened from; other ids change nothing', () => {
    const on = run([{ type: 'goList', id: 2 }, { type: 'goVerse', passageId: 7 }]);
    expect(navReduce(on, { type: 'passageRemoved', passageId: 9 })).toBe(on);
    const s = navReduce(on, { type: 'passageRemoved', passageId: 7 });
    expect(s.view).toEqual(list(2));
    expect(s.returnTo).toEqual(list(2));
    const fromHome = run([{ type: 'goVerse', passageId: 7 }, { type: 'passageRemoved', passageId: 7 }]);
    expect(fromHome.view).toEqual(home);
  });

  it('removing the verse behind a session repairs only the destination', () => {
    const s = navReduce(run([{ type: 'goVerse', passageId: 7 }, started('s1')]), { type: 'passageRemoved', passageId: 7 });
    expect(s.view).toEqual({ name: 'practice', sessionId: 's1' });
    expect(navReduce(s, { type: 'sessionEnded' }).view).toEqual(home);
  });

  it('removing the verse behind a recite repairs only the destination', () => {
    const s = run([{ type: 'goVerse', passageId: 7 }, { type: 'reciteStarted', reciteId: 'r1', mode: 'tap' }, { type: 'passageRemoved', passageId: 7 }]);
    expect(s.view.name).toBe('recite');
    expect(s.returnTo).toEqual(home);
  });

  it('closing a verse page after practice started from it goes to Home, not nowhere', () => {
    const s = run([{ type: 'goVerse', passageId: 3 }, started('s1'), { type: 'sessionEnded' }]);
    expect(s.view).toEqual({ name: 'verse', passageId: 3 });
    expect(navReduce(s, { type: 'leaveVerse' }).view).toEqual(home);
  });

  it('listRemoved sends that list page to Home; other lists change nothing', () => {
    const on = run([{ type: 'goList', id: 4 }]);
    expect(navReduce(on, { type: 'listRemoved', id: 5 })).toBe(on);
    const s = navReduce(on, { type: 'listRemoved', id: 4 });
    expect(s.view).toEqual(home);
    expect(s.returnTo).toEqual(home);
  });

  it('listRemoved repairs the destination of a verse page opened from that list', () => {
    const s = navReduce(run([{ type: 'goList', id: 4 }, { type: 'goVerse', passageId: 1 }]), { type: 'listRemoved', id: 4 });
    expect(s.view).toEqual({ name: 'verse', passageId: 1 });
    expect(s.returnTo).toEqual(home);
  });

  it('listRemoved behind a session repairs only the destination', () => {
    const s = navReduce(run([{ type: 'goList', id: 4 }, started('s1')]), { type: 'listRemoved', id: 4 });
    expect(s.view).toEqual({ name: 'practice', sessionId: 's1' });
    expect(navReduce(s, { type: 'sessionEnded' }).view).toEqual(home);
  });
});

describe('isRoot', () => {
  it('Home and list pages are roots', () => {
    expect(isRoot({ name: 'home' })).toBe(true);
    expect(isRoot({ name: 'list', id: 1 })).toBe(true);
    expect(isRoot({ name: 'card' })).toBe(false);
    expect(isRoot({ name: 'verse', passageId: 1 })).toBe(false);
    expect(isRoot({ name: 'starters', key: null })).toBe(false);
  });
});

describe('sameView / sameScreen', () => {
  it('compares the fields that make a different screen', () => {
    expect(sameView({ name: 'home' }, { name: 'card' })).toBe(false);
    expect(sameView({ name: 'home' }, { name: 'home', highlight: 2 })).toBe(true);
    expect(sameView({ name: 'list', id: 1 }, { name: 'list', id: 1, highlight: 4 })).toBe(true);
    expect(sameView({ name: 'list', id: 1 }, { name: 'list', id: 2 })).toBe(false);
    expect(sameView({ name: 'starters', key: 'a' }, { name: 'starters', key: null })).toBe(false);
    expect(sameView({ name: 'verse', passageId: 1 }, { name: 'verse', passageId: 2 })).toBe(false);
    expect(sameView({ name: 'practice', sessionId: 'a' }, { name: 'practice', sessionId: 'b' })).toBe(false);
    expect(sameView({ name: 'recite', reciteId: 'a', mode: 'tap' }, { name: 'recite', reciteId: 'b', mode: 'tap' })).toBe(false);
  });

  it('sameScreen also treats starter previews as one screen', () => {
    expect(sameScreen({ name: 'starters', key: 'a' }, { name: 'starters', key: null })).toBe(true);
    expect(sameScreen({ name: 'list', id: 1 }, { name: 'list', id: 2 })).toBe(false);
    expect(sameScreen({ name: 'list', id: 1 }, { name: 'list', id: 1 })).toBe(true);
  });
});
