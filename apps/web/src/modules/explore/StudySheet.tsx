import { useEffect, useRef, useState } from 'preact/hooks';
import { useTranslation } from 'react-i18next';
import { Explore } from '@bible/core/browser';
import { BottomSheet, Dialog } from '@bible/ui';
import { useIsMobile } from '../../host/useIsMobile';
import { Fold, VersesBody, refOf } from './StudyVerses';

export type StudyTab = 'outline' | 'passage' | 'keyVerses';
const TABS: StudyTab[] = ['outline', 'passage', 'keyVerses'];

export interface StudySheetProps {
  ctl: Explore.ExploreController;
  badgeKey: string;
  sectionKey: string;
  /** The step it was opened from: its part of the passage is open first. */
  stepKey?: string;
  title: string;
  initialTab?: StudyTab;
  /** A question was open behind the sheet: say once that it comes back. */
  comesBack?: boolean;
  onClose: () => void;
  /** Open these verses in the Bible (the sheet has closed itself without touching the history). */
  onOpenBible: (ranges: Explore.VerseRange[]) => void;
}

function Outline({ ctl, model }: { ctl: Explore.ExploreController; model: Explore.StudyModel }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  if (!model.outline.length) return <p class="explore-study__note">{t('explore.study.noOutline')}</p>;
  return (
    <div class="explore-study__outline">
      {model.outline.map((g) => (
        <section key={g.key} class="explore-study__group">
          {g.title ? <h3 class="explore-study__gh">{g.title}</h3> : null}
          <ul class="explore-study__lines">
            {g.items.map((it) => {
              const on = open === it.key;
              const ranges = [{ start: it.verseStart, end: it.verseEnd }];
              return (
                <li key={it.key}>
                  <button type="button" class="explore-study__line" aria-expanded={on} aria-controls={`explore-study-l-${it.key}`} data-line={it.key} onClick={() => setOpen(on ? null : it.key)}>
                    <span class="explore-study__linetext">{it.text}</span>
                    <span class="explore-study__lineref">{refOf(ranges)}</span>
                  </button>
                  <div id={`explore-study-l-${it.key}`} class="explore-study__under" hidden={!on}>
                    {on ? <VersesBody ctl={ctl} ranges={ranges} active fold={false} /> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Passage({ ctl, model }: { ctl: Explore.ExploreController; model: Explore.StudyModel }) {
  const { t } = useTranslation();
  const elsewhere = { key: 'elsewhere', title: t('explore.study.elsewhere'), sub: refOf(model.connected), ranges: model.connected, current: model.connectedCurrent };
  const blocks = [
    ...(model.connectedCurrent ? [elsewhere] : []),
    ...model.parts.map((p) => ({ key: p.key, title: p.title ?? refOf(p.ranges), sub: p.title ? refOf(p.ranges) : undefined, ranges: p.ranges, current: p.current })),
    ...(model.connected.length && !model.connectedCurrent ? [elsewhere] : []),
  ];
  const [open, setOpen] = useState<Set<string>>(() => {
    const cur = blocks.filter((b) => b.current).map((b) => b.key);
    return new Set(cur.length ? cur : blocks.length === 1 || blocks[0] ? [blocks[0]!.key] : []);
  });
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <div class="explore-study__passage">
      {blocks.map((b) => (
        <Fold key={b.key} id={`explore-study-p-${b.key}`} title={b.title} {...(b.sub ? { sub: b.sub } : {})} open={open.has(b.key)} onToggle={() => toggle(b.key)}>
          <VersesBody ctl={ctl} ranges={b.ranges} active={open.has(b.key)} />
        </Fold>
      ))}
    </div>
  );
}

function KeyVerses({ ctl, model }: { ctl: Explore.ExploreController; model: Explore.StudyModel }) {
  const { t } = useTranslation();
  if (!model.keyVerses.length) return <p class="explore-study__note">{t('explore.study.noKeyVerses')}</p>;
  return (
    <div class="explore-study__keys">
      {model.keyVerses.map((r) => (
        <section key={`${r.start}-${r.end}`} class="explore-study__key">
          <h3 class="explore-study__gh">{refOf([r])}</h3>
          <VersesBody ctl={ctl} ranges={[r]} active fold={false} />
        </section>
      ))}
    </div>
  );
}

/**
 * Study: the outline, the passage and the key verses of a section, without leaving Explore. A sheet on phones, a dialog on
 * wider screens. System Back closes it first (one history entry stays on top while it is open, as in the clear dialog).
 */
export function StudySheet({ ctl, badgeKey, sectionKey, stepKey, title, initialTab = 'outline', comesBack, onClose, onOpenBible }: StudySheetProps) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const [model, setModel] = useState<Explore.StudyModel | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<StudyTab>(initialTab);
  const pushed = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let live = true;
    setFailed(false);
    ctl.studyModel(badgeKey, sectionKey, stepKey).then(
      (m) => { if (live) { if (m) setModel(m); else setFailed(true); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [ctl, badgeKey, sectionKey, stepKey, attempt]);

  useEffect(() => {
    history.pushState(history.state, '', location.href);
    pushed.current = true;
    const onPop = () => { pushed.current = false; closeRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (pushed.current) { pushed.current = false; history.back(); }
    };
  }, []);

  const section = ctl.badge(badgeKey)?.def.sections.find((s) => s.key === sectionKey);
  const rangesFor = (): Explore.VerseRange[] => {
    if (model && tab === 'keyVerses' && model.keyVerses.length) return model.keyVerses;
    const cur = model?.parts.find((p) => p.current);
    if (model && tab === 'passage' && model.connectedCurrent) return model.connected;
    if (model && tab === 'passage' && cur) return cur.ranges;
    return (section?.reading?.length ? section.reading : section?.ranges) ?? [];
  };
  const openBible = () => {
    const ranges = rangesFor();
    pushed.current = false; // the reader takes over the history: the entry below is left alone
    onClose();
    onOpenBible(ranges);
  };
  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const rtl = document.dir === 'rtl' || document.documentElement.dir === 'rtl';
    const n = TABS[(i + (rtl ? -d : d) + TABS.length) % TABS.length]!;
    setTab(n);
    e.preventDefault();
    requestAnimationFrame(() => document.getElementById(`explore-study-tab-${n}`)?.focus());
  };

  const body = (
    <div class="explore-study">
      {comesBack ? <p class="explore-study__comes" role="status">{t('explore.study.comesBack')}</p> : null}
      <div class="explore-study__tabs" role="tablist" aria-label={t('explore.study.tabs')} onKeyDown={onTabKey as unknown as (e: Event) => void}>
        {TABS.map((k) => (
          <button key={k} type="button" role="tab" id={`explore-study-tab-${k}`} aria-selected={tab === k} aria-controls="explore-study-panel" tabIndex={tab === k ? 0 : -1} class={`explore-study__tab${tab === k ? ' explore-study__tab--on' : ''}`} onClick={() => setTab(k)}>
            {t(`explore.study.tab.${k}`)}
          </button>
        ))}
      </div>
      <div id="explore-study-panel" class="explore-study__panel" role="tabpanel" aria-labelledby={`explore-study-tab-${tab}`}>
        {failed ? (
          <div role="alert">
            <p>{t('explore.study.error')}</p>
            <button type="button" class="kth-btn" onClick={() => setAttempt((n) => n + 1)}>{t('explore.retry')}</button>
          </div>
        ) : !model ? <p class="explore-study__note" role="status">{t('explore.study.loading')}</p> : (
          <>
            {tab === 'outline' ? <Outline ctl={ctl} model={model} /> : null}
            {tab === 'passage' ? <Passage ctl={ctl} model={model} /> : null}
            {tab === 'keyVerses' ? <KeyVerses ctl={ctl} model={model} /> : null}
          </>
        )}
      </div>
      <div class="explore-study__foot">
        <span class="explore-study__version">{t('explore.study.version', { label: ctl.versionLabel() })}</span>
        <button type="button" class="kth-btn" data-fk="study-bible" onClick={openBible}>{t('explore.section.openInBible')}</button>
      </div>
    </div>
  );
  return mobile
    ? <BottomSheet open onClose={onClose} title={title} maxHeight="90dvh" className="explore-study-sheet">{body}</BottomSheet>
    : <Dialog open onClose={onClose} title={title} size="lg" className="explore-study-dialog">{body}</Dialog>;
}
