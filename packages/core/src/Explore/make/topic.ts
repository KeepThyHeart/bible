/**
 * `topic`: "Which verse has to do most closely with the following topic?" Four whole verses of the open version, each with its
 * reference and version. The right one is a verse of the topic; the wrong ones are verses of the section that are neither
 * the topic's own nor listed as also fitting, preferably verses of other topics, the nearest first. The topic's reason for
 * that verse comes along as `why`. Id `topic.<key>.<verse>`.
 */
import type { ChoicePlay } from '../play';
import { rangesContain } from '../ranges';
import type { VerseRange } from '../types';
import type { Maker, Opt } from './maker';
import { richOf } from './rich';
import type { Verse } from './rich';

export const TOPIC_MAX_WORDS = 50;
const TOPIC_MIN_WORDS = 4;

/** Content words as stems (floods/flood, created/create): what a topic may give away. */
const stemsOf = (m: Maker, text: string): Set<string> =>
  new Set(m.lx.content(text).filter((w) => w.length > 3).map((w) => (w.length > 5 ? w.replace(/(ings?|eth|ed|es|s|est|ing|ly)$/, '') : w.replace(/s$/, ''))));
const sharing = (a: Set<string>, b: Set<string>): number => [...a].filter((x) => b.has(x)).length;
const shares = (a: Set<string>, b: Set<string>): boolean => sharing(a, b) > 0;

export function topicQ(m: Maker, range: readonly VerseRange[]): ChoicePlay | null {
  const ask = m.prompt('topic');
  if (!ask) return null;
  const topics = (m.env.topics ?? []).filter((t) => t.text?.trim() && t.verses.length > 0);
  if (topics.length === 0) return null;
  const ok = (v: Verse | undefined): v is Verse => !!v && m.pickable(v.id) && m.countWords(v.text) >= TOPIC_MIN_WORDS && m.countWords(v.text) <= TOPIC_MAX_WORDS;
  const want = m.want?.topic;
  const cand: Array<{ t: (typeof topics)[number]; v: Verse }> = [];
  for (const t of topics) {
    if (want && t.key !== want.key) continue;
    for (const id of t.verses) {
      const v = m.byId.get(id);
      if (!ok(v) || (want ? id !== want.verse : !rangesContain(range, id) || rangesContain(m.told, id) || !m.inPart(id) || m.used.has(`topic:${t.key}.${id}`))) continue;
      cand.push({ t, v });
    }
  }
  const cap = (key: string) => m.answers.get(`topic:${key}`) ?? 0;
  // One topic once a step: the first answer would give the second.
  const ranked = cand.filter((c) => want || !m.stepAnswers.has(`topic:${c.t.key}`)).map((c) => ({ ...c, n: cap(c.t.key) * 3 + (m.stepShown.get(c.v.id) ?? 0) * 3 + (m.shown.get(c.v.id) ?? 0) + m.rng() * 2.5 })).sort((a, b) => a.n - b.n);
  const others = (t: (typeof topics)[number]) => new Set(topics.filter((x) => x !== t).flatMap((x) => [...x.verses, ...x.also]));
  for (const { t, v } of ranked) {
    const mine = new Set([...t.verses, ...t.also]);
    const elsewhere = others(t);
    const at = m.index(v.id);
    const pool = m.verses
      .filter((x) => x.id !== v.id && !mine.has(x.id) && ok(x) && !m.lx.alike(x.text, v.text))
      .map((x) => ({ x, r: (elsewhere.has(x.id) ? 0 : 6) + Math.abs(m.index(x.id) - at) * 0.15 + m.rng() * 1.5 }))
      .sort((a, b) => a.r - b.r).map((y) => y.x);
    const topicStems = stemsOf(m, t.text!);
    // The verse says the topic in its own words: nothing is left to think about.
    if (!want && sharing(stemsOf(m, v.text), topicStems) > 1) continue;
    const wrong: Verse[] = [];
    for (const x of pool) {
      if (wrong.length === 3) break;
      if (wrong.some((y) => m.lx.alike(y.text, x.text) || y.text === x.text)) continue;
      wrong.push(x);
    }
    if (wrong.length < 3) continue;
    // A right verse that shares a word with the topic gives itself away unless a wrong one shares one too.
    if (shares(stemsOf(m, v.text), topicStems) && !wrong.some((x) => shares(stemsOf(m, x.text), topicStems))) {
      const swap = pool.find((x) => !wrong.includes(x) && shares(stemsOf(m, x.text), topicStems) && !wrong.slice(0, 2).some((y) => m.lx.alike(y.text, x.text)));
      if (!swap) continue;
      wrong[2] = swap;
    }
    const opt = (x: Verse): Opt => ({ text: x.text, rich: richOf(x), ref: m.refOf(x.id) });
    const q = m.choice({ maker: 'topic', kind: 'topic', tier: 2, prompt: 'topic', id: `topic.${t.key}.${v.id}`, verses: [v.id], right: opt(v), wrong: wrong.map(opt), topic: t.text, why: t.why?.[v.id] });
    if (!q) continue;
    m.used.add(`topic:${t.key}.${v.id}`);
    m.answers.set(`topic:${t.key}`, cap(t.key) + 1);
    m.stepAnswers.add(`topic:${t.key}`);
    m.saw(v.id, 'topic');
    return q;
  }
  return null;
}

