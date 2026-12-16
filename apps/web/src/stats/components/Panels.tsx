import { ExportButton } from './ExportButton';
import { fmtNum, keyLabel, langName, pct } from '../format';
import type { KeyCount } from '../types';

/** A count panel with proportional bars ("Searches by type" etc.). */
export function BarPanel({ title, note, items, label = keyLabel, file }: {
  title: string; note: string; items: KeyCount[]; label?: (k: string) => string; file: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <section class="card panel" aria-label={title}>
      <div class="row between baseline gap8">
        <h2>{title}</h2>
        <span class="small muted">{note}</span>
      </div>
      {items.map((it) => (
        <div class="bar-item" key={it.key}>
          <span>{label(it.key)}</span>
          <span class="num">{fmtNum(it.count)}</span>
          <span class="meter wide"><span class="fill" style={{ width: `${Math.round((it.count / max) * 100)}%` }} /></span>
        </div>
      ))}
      {items.length === 0 && <div class="small muted">Nothing recorded for this range.</div>}
      <div class="row end">
        <ExportButton name={file} header={['Key', 'Label', 'Count']} rows={items.map((i) => [i.key, label(i.key), i.count])} />
      </div>
    </section>
  );
}

/** Percent-of-total lists: device type, app language, referring sites. */
export function SetupSection({ groups }: {
  groups: Array<{ title: string; file: string; items: KeyCount[]; label: (k: string) => string }>;
}) {
  return (
    <section class="card" aria-labelledby="setup-h">
      <h2 id="setup-h">Visitors' setup</h2>
      <div class="setup">
        {groups.map((g) => {
          const total = g.items.reduce((a, i) => a + i.count, 0);
          return (
            <div class="col gap8" key={g.file}>
              <div class="row between baseline">
                <div class="small strong muted">{g.title}</div>
                <ExportButton name={g.file} header={['Key', 'Label', 'Count', 'Share']} rows={g.items.map((i) => [i.key, g.label(i.key), i.count, pct(i.count, total)])} />
              </div>
              {g.items.map((i) => (
                <div class="kv" key={i.key}><span>{g.label(i.key)}</span><span class="num">{pct(i.count, total)}</span></div>
              ))}
              {g.items.length === 0 && <div class="small muted">Nothing recorded for this range.</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export const setupLabels = { device: keyLabel, lang: langName, referrer: keyLabel };
