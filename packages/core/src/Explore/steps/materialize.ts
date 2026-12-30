/**
 * Written question -> playable question (design sections 2 and 3). Pure: the same question, context
 * and seeded rng always give the same result. A question without words in the language, or of a kind
 * this reader does not know, gives null and is left out.
 */
import type { WrittenQuestion } from '../content';
import type { ChoicePlay, MatchPlay, PlayQuestion, SequencePlay, ShownVerse, StatementPlay } from '../play';
import { shuffled, type Rng } from '../../Exercises/rng';

export interface MaterializeContext {
  rng: Rng;
  /** Positions the right choice had in the earlier choice questions of the run, oldest first. */
  history?: number[];
  /** Use the typed form when the question has one. */
  typed?: boolean;
  /** Verses for `data.show`, fetched by the caller in the open version. */
  shown?: ShownVerse[];
  /** `spareRight`: a match gets one unused right side taken from `rightPool`. */
  help?: 'spareRight';
  /** Right-hand texts of other matches in the section; the spare one is drawn from here. */
  rightPool?: string[];
  /** Mark the question as the harder form of the second round (sequence, match). */
  harder?: boolean;
}

/** The position of the right choice, when the question shows choices (not typed): for the history. */
export function rightPosition(q: PlayQuestion): number | undefined {
  return q.form === 'choice' && q.mode !== 'typed' ? q.correct : undefined;
}

/** True when the right answer must not land on `pos`: it was the right position twice running. */
export function forbiddenPosition(history: readonly number[] | undefined): number | undefined {
  const h = history ?? [];
  const a = h[h.length - 1];
  return h.length >= 2 && a === h[h.length - 2] ? a : undefined;
}

export function materialize(q: WrittenQuestion, ctx: MaterializeContext): PlayQuestion | null {
  const b = q.body;
  if (!b) return null;
  const base = {
    id: q.key,
    tier: q.tier,
    verses: q.data.verses,
    ...(b.why ? { why: b.why } : {}),
    ...(q.data.explain ? { explain: true as const } : {}),
    ...(ctx.shown && ctx.shown.length > 0 ? { show: ctx.shown } : {}),
  };
  switch (q.kind) {
    case 'choice': {
      if (!b.ask || !b.right || !b.wrong || b.wrong.length === 0) return null;
      const typedMode = !!ctx.typed && !!b.typed && b.typed.length > 0;
      const texts = [b.right, ...b.wrong];
      const order = shuffled(texts.map((_, i) => i), ctx.rng);
      let correct = order.indexOf(0);
      const forbidden = typedMode ? undefined : forbiddenPosition(ctx.history);
      if (forbidden !== undefined && correct === forbidden && order.length > 1) {
        const others = order.map((_, i) => i).filter((i) => i !== forbidden);
        const to = others[Math.min(others.length - 1, Math.floor(ctx.rng() * others.length))]!;
        [order[correct], order[to]] = [order[to]!, order[correct]!];
        correct = to;
      }
      const out: ChoicePlay = { ...base, form: 'choice', kind: 'choice', ask: b.ask, choices: order.map((i) => texts[i]!), correct };
      if (typedMode) { out.mode = 'typed'; out.typed = b.typed; out.harder = true; } else if (ctx.harder) out.harder = true;
      return out;
    }
    case 'truefalse': {
      if (!b.say || typeof q.data.answer !== 'boolean') return null;
      const out: StatementPlay = { ...base, form: 'statement', kind: 'truefalse', say: b.say, answer: q.data.answer };
      if (ctx.harder) out.harder = true;
      return out;
    }
    case 'sequence': {
      if (!b.ask || !b.items || b.items.length < 2) return null;
      const out: SequencePlay = { ...base, form: 'sequence', kind: 'sequence', ask: b.ask, items: b.items.slice() };
      if (ctx.harder) out.harder = true;
      return out;
    }
    case 'match': {
      // The made model has no written ask: the page words it from the prompt id.
      if (!b.pairs || b.pairs.length < 2) return null;
      const pairs = b.pairs.map((p) => [p[0], p[1]] as [string, string]);
      const out: MatchPlay = { ...base, form: 'match', kind: 'match', ask: b.ask ?? '', ...(b.ask ? {} : { prompt: 'match' }), pairs: shuffled(pairs, ctx.rng) };
      if (ctx.help === 'spareRight') {
        const own = new Set(pairs.map((p) => p[1]));
        const pool = [...new Set(ctx.rightPool ?? [])].filter((t) => !own.has(t));
        if (pool.length > 0) { out.spareRight = [pool[Math.min(pool.length - 1, Math.floor(ctx.rng() * pool.length))]!]; out.harder = true; }
      }
      if (ctx.harder) out.harder = true;
      return out;
    }
    default:
      return null;
  }
}
