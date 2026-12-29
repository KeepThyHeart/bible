/** Loads the plan data the screens show, and reloads it when plans change here, arrive from sync, or the day turns. */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { ReadingPlans } from '@bible/core/browser';
import { onPlansChanged } from './webPlanService';

export interface PlanData {
  enrollments: ReadingPlans.Enrollment[];
  details: Map<string, ReadingPlans.EnrollmentDetail>;
  progress: Map<string, ReadingPlans.ProgressIndex>;
  library: ReadingPlans.PlanSummary[];
}

const EMPTY: PlanData = { enrollments: [], details: new Map(), progress: new Map(), library: [] };

export function usePlanData(service: ReadingPlans.ReadingPlanService | null) {
  const [data, setData] = useState<PlanData>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    if (!service) return;
    try {
      const [enrollments, library] = await Promise.all([service.enrollments(), service.library()]);
      const details = new Map<string, ReadingPlans.EnrollmentDetail>();
      const progress = new Map<string, ReadingPlans.ProgressIndex>();
      await Promise.all(enrollments.map(async (e) => {
        try {
          const [detail, completions] = await Promise.all([service.detail(e.id), service.completions(e.id)]);
          details.set(e.id, detail);
          progress.set(e.id, ReadingPlans.indexCompletions(completions, e.id));
        } catch { /* a broken plan does not hide the others */ }
      }));
      if (!alive.current) return;
      setData({ enrollments, details, progress, library });
      setError(null);
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (alive.current) setLoaded(true);
    }
  }, [service]);

  useEffect(() => {
    alive.current = true;
    void reload();
    const offRemote = onPlansChanged(() => { void reload(); });
    const offLocal = service?.subscribe((e) => { if (e.type === 'changed') void reload(); });
    // A new reading day may have begun while the page was in the background.
    const onVisible = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive.current = false;
      offRemote();
      offLocal?.();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  return { data, loaded, error, reload };
}
