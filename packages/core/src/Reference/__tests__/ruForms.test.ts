/**
 * Russian book names in every form the locale lists (genitive "Исхода",
 * "Деяний апостолов", "послание к Коринфянам", "Откровения Иоанна", ordinal
 * "1-го послания Иоанна"), checked systematically: each one must parse, and
 * scan in prose, as its own book, never as a book whose name it contains.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { referenceEngineFor } from '../engine';
import { loadReferenceLocales } from '../registry';
import type { ReferenceLocaleData } from '../types';

const ru = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'ru.json'), 'utf8')) as ReferenceLocaleData;

beforeAll(async () => {
  await loadReferenceLocales(['ru']);
});

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

describe('ru: every listed name and alias parses as its book', () => {
  for (let n = 1; n <= 66; n++) {
    const b = ru.books![String(n)];
    const names = [b.long, b.medium, b.short, ...(b.aliases ?? [])].filter(Boolean) as string[];
    it(`book ${n} (${b.long})`, () => {
      const engine = referenceEngineFor('ru');
      for (const name of names) {
        const r = engine.parse(`${cap(name)} 1:1`);
        expect(r.ok && r.ranges[0].book, name).toBe(n);
      }
    });
  }
});

describe('ru: ordinal words for numbered books', () => {
  const cases: [string, number][] = [
    ['1-го послания Иоанна 4:8', 62],
    ['1-е послание Иоанна 4:8', 62],
    ['Первое послание Иоанна 4:8', 62],
    ['2-го послания Иоанна 1:1', 63],
    ['Третье послание Иоанна 1:4', 64],
    ['1-е послание к Коринфянам 13:4', 46],
    ['2-го послания к Коринфянам 5:17', 47],
    ['Второе послание к Тимофею 3:16', 55],
    ['1-е послание Петра 2:9', 60],
    ['1-я Царств 17:45', 9],
  ];
  for (const [input, book] of cases) {
    it(input, () => {
      const r = referenceEngineFor('ru').parse(input);
      expect(r.ok && r.ranges[0].book).toBe(book);
    });
  }
});

describe('ru: names that contain another book name scan as the longer one', () => {
  const cases: [string, number][] = [
    ['Смотри Откровения Иоанна 20:10 и далее.', 66],
    ['Как сказано в 1 послании Иоанна 4:8, Бог есть любовь.', 62],
    ['См. Евангелие от Иоанна 3:16.', 43],
    ['См. Деяний апостолов 2:38.', 44],
    ['См. послание к Евреям 11:1.', 58],
    ['См. Исхода 20:3.', 2],
    ['См. Второзакония 6:4.', 5],
    ['См. Псалмов 22.', 19],
    ['Как сказано в 1-го послания Иоанна 3:5.', 62],
    ['См. 2-е послание к Коринфянам 5:17.', 47],
    ['См. 1-е Петра 2:9.', 60],
    ['См. 2-я Царств 7:12.', 10],
    ['См. II Петра 1:3.', 61],
  ];
  it('a word ordinal is typed input only, and never scans as the Gospel inside it', () => {
    expect(referenceEngineFor('ru').scan('Первое послание Иоанна 4:8').map((x) => x.book)).toEqual([]);
  });
  for (const [text, book] of cases) {
    it(text, () => {
      const m = referenceEngineFor('ru').scan(text);
      expect(m.map((x) => x.book)).toEqual([book]);
    });
  }
});
