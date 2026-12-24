/**
 * The custom plan editor (task 0222, R6; reworked in task 0281 R3): a drill-in view to make or edit a hand-made
 * reading plan. A new plan starts with one choice: "Type my own list" (one line per day) or "Help me build one"
 * (three small steps). Both end here in the editor, where the plan is its list of days and each day holds
 * passages; Back from the editor returns to the list or the last step with everything kept.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ReadingPlans } from '@bible/core/browser';
import { DEFAULT_GUIDED_CHOICES, MessageBox, Notice, ReadingPlanDayEditor, ReadingPlanDayListInput, ReadingPlanGuidedBuilder } from '@bible/ui';
import type { GuidedChoices, GuidedStep, PickItem, ReadingPlanDayEditorLabels } from '@bible/ui';
import { useI18n } from '../../../contexts/useI18n';
import { getReadingPlanService } from '../readingPlansAPI';
import type { ReadingPlanLabelSet } from './useReadingPlanLabels';
import { useGuidedBuilderLabels, useDayListLabels } from './planBuilderLabels';

export interface PlanEditorViewProps {
  /** null = a new plan; else the `user:` plan key to edit. */
  planKey: string | null;
  labels: ReadingPlanLabelSet;
  /** Back / cancel (after any discard confirmation). */
  onClose: () => void;
  onSaved: (plan: ReadingPlans.PlanDefinition, isNew: boolean) => void;
  /** The plan was deleted (after the reader confirmed). */
  onDeleted: () => void;
  onError: (message: string | null) => void;
  /** First day of the week in day pickers (0 = Sunday). */
  firstWeekday?: 0 | 1;
}

/** Where a new plan is in its making; an existing plan is always in `edit`. */
type Stage = 'choose' | 'type' | 'guided' | 'edit';

/** A name from the guided picks: "Old Testament, Psalms" (three at most). */
function suggestName(picks: readonly PickItem[], pickName: (p: PickItem) => string): string {
  const names = picks.slice(0, 3).map(pickName);
  return picks.length > 3 ? `${names.join(', ')}, …` : names.join(', ');
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const PlanEditorView: React.FC<PlanEditorViewProps> = ({ planKey, labels, onClose, onSaved, onDeleted, onError, firstWeekday }) => {
  const { t, locale } = useI18n();
  const service = getReadingPlanService();
  const [loaded, setLoaded] = useState(planKey === null);
  const [name, setName] = useState('');
  const [days, setDays] = useState<ReadingPlans.PlanDay[]>(planKey === null ? [{ readings: [] }] : []);
  const [followed, setFollowed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [stage, setStage] = useState<Stage>(planKey === null ? 'choose' : 'edit');
  /** How the days of a new plan were made: Back from the editor returns there. */
  const [source, setSource] = useState<'type' | 'guided' | null>(null);
  const [listText, setListText] = useState('');
  const [choices, setChoices] = useState<GuidedChoices>(DEFAULT_GUIDED_CHOICES);
  const [step, setStep] = useState<GuidedStep>(1);
  /** The days were changed in the editor after they were made (Back would lose that). */
  const [editedSinceMade, setEditedSinceMade] = useState(false);
  const [backOpen, setBackOpen] = useState(false);
  /** The name the builder last suggested: replaced on a rebuild until the reader changes it. */
  const suggested = useRef<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The control that opened the editor is gone: take focus (never leave it on <body>).
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    rootRef.current?.scrollIntoView?.({ block: 'start' });
  }, [stage, step]);
  const guidedLabels = useGuidedBuilderLabels();
  const listLabels = useDayListLabels();

  useEffect(() => {
    if (planKey === null) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const [plan, enrollments] = await Promise.all([service.getPlan(planKey), service.enrollments()]);
        if (cancelled) return;
        if (!plan) { onError(t('readingPlans.error', { message: planKey })); return; }
        setName(plan.name);
        setDays(plan.days.map((d) => ({ readings: d.readings.map((r) => ({ ...r })) })));
        setFollowed(enrollments.some((e) => e.planKey === planKey || e.planKey.startsWith(`${planKey}@`)));
        setLoaded(true);
      } catch (err) {
        if (!cancelled) onError(message(err));
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, service]);

  const changeDays = (next: ReadingPlans.PlanDay[]) => { setDays(next); setDirty(true); setProblem(null); setEditedSinceMade(true); };

  /** Days made by the list or the guided builder: into the editor (Back returns to `from`). */
  const made = (next: ReadingPlans.PlanDay[], from: 'type' | 'guided') => {
    setDays(next);
    setDirty(true);
    setProblem(null);
    setEditedSinceMade(false);
    setSource(from);
    if (from === 'guided' && (!name.trim() || name === suggested.current)) {
      suggested.current = suggestName(choices.picks, (p) => (p.kind === 'group' ? guidedLabels.groupNames[p.key] : labels.bookName(p.book)));
      setName(suggested.current);
    }
    setStage('edit');
  };

  const dayLabels = useMemo<Partial<ReadingPlanDayEditorLabels>>(() => ({
    list: t('readingPlans.editor.daysTitle'),
    day: (day) => t('readingPlans.editor.day', { day }),
    addPassage: (day) => t('readingPlans.editor.addPassage', { day }),
    addPassageButton: t('readingPlans.builder.addPassage'),
    addPassagePlaceholder: t('readingPlans.editor.addPassagePlaceholder'),
    addPassageSuggestions: t('readingPlans.builder.addPassageSuggestions'),
    addPassageInvalid: t('readingPlans.builder.addPassageInvalid'),
    addPassageCount: t('readingPlans.builder.addPassageCount', { count: '{count}' }),
    removePassage: (passage, day) => t('readingPlans.editor.removePassage', { passage, day }),
    moveUp: (day) => t('readingPlans.editor.moveUp', { day }),
    moveDown: (day) => t('readingPlans.editor.moveDown', { day }),
    removeDay: (day) => t('readingPlans.editor.removeDay', { day }),
    dragToReorder: t('readingPlans.editor.dragToReorder'),
    insertDay: (day) => t('readingPlans.editor.insertDay', { day }),
    addDay: t('readingPlans.editor.addDay'),
    emptyDay: t('readingPlans.editor.emptyDay'),
    empty: t('readingPlans.editor.empty'),
  }), [t]);

  const totalReadings = days.reduce((n, d) => n + d.readings.length, 0);
  const totalVerses = days.reduce((n, d) => n + d.readings.reduce((m, r) => m + ReadingPlans.readingVerseCount(r), 0), 0);
  const minutes = days.length > 0 ? ReadingPlans.estimateMinutes(totalVerses / days.length) : 0;

  // Anything typed or chosen counts as work to confirm before leaving.
  const hasWork = dirty || listText.trim() !== '' || choices.picks.length > 0;
  const leave = () => { if (hasWork) setDiscardOpen(true); else onClose(); };
  /** One step back: editor -> list or last guided step; a step -> the step before; the first choice -> out. */
  const goBack = () => {
    if (stage === 'edit' && planKey === null) {
      if (editedSinceMade) setBackOpen(true);
      else setStage(source ?? 'choose');
    } else if (stage === 'guided' && step > 1) {
      setStep((step - 1) as GuidedStep);
    } else if (stage === 'type' || stage === 'guided') {
      setStage('choose');
    } else {
      leave();
    }
  };
  const backFromEditor = () => { setBackOpen(false); setEditedSinceMade(false); setStage(source ?? 'choose'); };

  const save = async () => {
    if (saving) return;
    if (days.length === 0) { setProblem(t('readingPlans.editor.errorNoDays')); return; }
    const empty = days.flatMap((d, i) => (d.readings.length === 0 ? [i + 1] : []));
    if (empty.length > 0) { setProblem(t('readingPlans.editor.errorEmptyDays', { days: empty.join(', ') })); return; }
    setProblem(null);
    setSaving(true);
    try {
      onError(null);
      const plan = await service.savePlan({
        ...(planKey !== null ? { key: planKey } : {}),
        name: name.trim() || t('readingPlans.builder.namePlaceholder'),
        days,
      });
      setDirty(false);
      onSaved(plan, planKey === null);
    } catch (err) {
      onError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const deletePlan = async () => {
    if (planKey === null || saving) return;
    setSaving(true);
    try {
      onError(null);
      await service.deletePlan(planKey);
      onDeleted();
    } catch (err) {
      onError(message(err));
      setDeleteOpen(false);
      setSaving(false);
    }
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-md" data-testid="plan-editor" data-stage={stage} aria-busy={loaded ? undefined : 'true'}>
      <div className="flex items-center gap-sm">
        <button type="button" className="kth-back" onClick={goBack}>
          <span className="kth-back__icon" aria-hidden="true">{'‹'}</span>
          {t('readingPlans.nav.back')}
        </button>
        <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold m-0">{t(planKey === null ? 'readingPlans.editor.newTitle' : 'readingPlans.editor.editTitle')}</h2>
        <span className="kth-badge">{t('readingPlans.add.experimental')}</span>
      </div>

      {stage === 'choose' ? (
        <div className="kth-rp-builder">
          <p className="kth-rp-builder__muted">{t('readingPlans.create.chooseIntro')}</p>
          <div className="kth-rp-builder__ways">
            <button type="button" className="kth-rp-builder__way" onClick={() => setStage('type')}>
              <span className="kth-rp-builder__way-title">{t('readingPlans.create.typeTitle')}</span>
              <span className="kth-rp-builder__way-body">{t('readingPlans.create.typeBody')}</span>
            </button>
            <button type="button" className="kth-rp-builder__way" onClick={() => { setStep(1); setStage('guided'); }}>
              <span className="kth-rp-builder__way-title">{t('readingPlans.create.guidedTitle')}</span>
              <span className="kth-rp-builder__way-body">{t('readingPlans.create.guidedBody')}</span>
            </button>
          </div>
        </div>
      ) : null}

      {stage === 'type' ? (
        <ReadingPlanDayListInput value={listText} onChange={setListText} onBack={goBack}
          onNext={(d) => made(d, 'type')} locale={locale} bookName={labels.bookName} labels={listLabels} />
      ) : null}

      {stage === 'guided' ? (
        <ReadingPlanGuidedBuilder value={choices} onChange={setChoices} step={step} onStep={setStep} onBack={goBack}
          onBuild={(d) => made(d, 'guided')} today={service.today()} bookName={labels.bookName}
          weekdayNames={labels.weekdayNames} firstWeekday={firstWeekday} labels={guidedLabels} />
      ) : null}

      {loaded && stage === 'edit' ? (
        <>
          {source === 'guided' ? (
            <div className="kth-rp-builder__head">
              <span className="kth-rp-builder__step">{guidedLabels.stepOf(4, 4)}</span>
              <h3 className="kth-rp-builder__title">{t('readingPlans.create.reviewTitle')}</h3>
            </div>
          ) : null}
          {source !== null ? <p className="kth-text-muted text-sm m-0">{t('readingPlans.create.reviewIntro')}</p> : null}
          {followed ? <Notice tone="info">{t('readingPlans.editor.followedNote')}</Notice> : null}

          <div className="kth-field">
            <label htmlFor="plan-editor-name">{t('readingPlans.builder.name')}</label>
            <input id="plan-editor-name" className="kth-input" value={name} maxLength={200}
              placeholder={t('readingPlans.builder.namePlaceholder')}
              onChange={(ev) => { setName(ev.target.value); setDirty(true); }} />
          </div>

          <section className="flex flex-col gap-xs">
            <h3 className="text-sm font-semibold m-0">{t('readingPlans.editor.daysTitle')}</h3>
            <p className="kth-text-muted text-sm m-0">{t('readingPlans.editor.daysHint')}</p>
            <ReadingPlanDayEditor days={days} onChange={changeDays} locale={locale} bookName={labels.bookName} labels={dayLabels} />
          </section>

          {/* Sticks to the very bottom of the page's scroll area: it reaches into the page's bottom padding, so no
              day shows through underneath it. */}
          <div className="sticky flex flex-col gap-sm" style={{
            insetBlockEnd: 'calc(-1 * var(--kth-space-4))', marginBlockEnd: 'calc(-1 * var(--kth-space-4))',
            paddingBlock: 'var(--kth-space-2) calc(var(--kth-space-2) + var(--kth-space-4))',
            backgroundColor: 'var(--theme-bg-primary)', borderBlockStart: '1px solid var(--theme-border, currentColor)',
          }}>
            {problem ? <Notice tone="error" role="alert">{problem}</Notice> : null}
            <div className="flex flex-wrap items-center gap-sm">
              <span className="kth-text-muted text-sm flex-1">
                {days.length > 0 ? t('readingPlans.editor.summary', { days: days.length, readings: totalReadings, minutes }) : null}
              </span>
              {planKey !== null ? (
                <button type="button" className="kth-btn kth-btn--danger" disabled={saving} onClick={() => setDeleteOpen(true)}>{t('readingPlans.action.confirmDelete')}</button>
              ) : null}
              {source !== null ? <button type="button" className="kth-btn" onClick={goBack}>{t('readingPlans.nav.back')}</button> : null}
              <button type="button" className="kth-btn" onClick={leave}>{t('readingPlans.card.cancel')}</button>
              <button type="button" className="kth-btn kth-btn--primary" disabled={saving} onClick={() => void save()}>{t('readingPlans.editor.save')}</button>
            </div>
          </div>
        </>
      ) : null}

      <MessageBox open={backOpen} title={t('readingPlans.create.backTitle')} tone="danger"
        message={t(source === 'type' ? 'readingPlans.create.backBodyList' : 'readingPlans.create.backBodySteps')}
        confirmLabel={t('readingPlans.create.backConfirm')} cancelLabel={t('readingPlans.editor.keepEditing')}
        onConfirm={backFromEditor} onCancel={() => setBackOpen(false)} />

      <MessageBox open={deleteOpen} tone="danger" busy={saving} title={t('readingPlans.add.deleteTitle')}
        message={`${t('readingPlans.library.deleteConfirm', { name })} ${t('readingPlans.add.deleteBody')}`}
        confirmLabel={t('readingPlans.action.confirmDelete')} cancelLabel={t('readingPlans.card.cancel')}
        onConfirm={() => void deletePlan()} onCancel={() => setDeleteOpen(false)} />

      <MessageBox open={discardOpen} title={t('readingPlans.editor.discardTitle')} message={t('readingPlans.editor.discardBody')}
        confirmLabel={t('readingPlans.editor.discard')} cancelLabel={t('readingPlans.editor.keepEditing')} tone="danger"
        onConfirm={() => { setDiscardOpen(false); onClose(); }} onCancel={() => setDiscardOpen(false)} />
    </div>
  );
};

export default PlanEditorView;
