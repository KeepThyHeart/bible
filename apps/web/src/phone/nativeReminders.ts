/**
 * Phone reminders (task 0279, P5.1): the existing `ReminderScheduler` rule sources, expanded ahead of time into OS
 * local notifications through `@capacitor/local-notifications`. Inexact alarms only (no SCHEDULE_EXACT_ALARM).
 *
 * The plugin is reached through the Capacitor registry, so the web package has no dependency on it; outside the
 * native app (or in the neutral flavor, where the plugin is absent) everything here is a no-op.
 */
import { expandPlan, systemTimeZone } from '@bible/core/browser';
import type {
  FireTime,
  NotificationContent,
  NotificationSettings,
  Weekday,
  ReminderCapabilities,
  ReminderPermission,
  ReminderPlan,
  ReminderTarget,
  RuleSource,
} from '@bible/core/browser';
import type { ReminderDelivery } from '../modules/notifications/webReminders';

export const HORIZON_DAYS = 14;
export const MAX_SCHEDULED = 64;
const DAY_MS = 86_400_000;
/** Marks notifications this module owns, so a reschedule never cancels the reading-plan ones (and vice versa). */
const OWNER_RULES = 'rules';
const OWNER_PLAN = 'plan';

// --- the slice of @capacitor/local-notifications we use -------------------------------------------------------

export interface LocalNotificationSchedule {
  at?: Date;
  on?: { weekday?: number; hour?: number; minute?: number };
  allowWhileIdle?: boolean;
}
export interface LocalNotificationItem {
  id: number;
  title: string;
  body: string;
  schedule?: LocalNotificationSchedule;
  extra?: Record<string, unknown>;
}
export interface LocalNotificationsLike {
  checkPermissions(): Promise<{ display: string }>;
  requestPermissions(): Promise<{ display: string }>;
  getPending(): Promise<{ notifications: Array<{ id: number; extra?: Record<string, unknown> | null }> }>;
  cancel(o: { notifications: Array<{ id: number }> }): Promise<void>;
  schedule(o: { notifications: LocalNotificationItem[] }): Promise<unknown>;
  addListener(
    event: 'localNotificationActionPerformed',
    cb: (e: { notification: { extra?: Record<string, unknown> | null } }) => void,
  ): unknown;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
  isPluginAvailable?: (name: string) => boolean;
}

/** The LocalNotifications plugin, or null outside the native app / without the plugin (neutral flavor). */
export function getLocalNotifications(): LocalNotificationsLike | null {
  const c = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!c?.isNativePlatform?.() || !c.registerPlugin) return null;
  if (c.isPluginAvailable && !c.isPluginAvailable('LocalNotifications')) return null;
  return c.registerPlugin<LocalNotificationsLike>('LocalNotifications');
}

// --- ids ---------------------------------------------------------------------------------------------------

function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A positive 31-bit id (Android notification ids are ints), stable for the same source and instant. */
export function stableNotificationId(key: string): number {
  return (hash32(key) & 0x7fffffff) || 1;
}

export function fireId(sourceId: string, at: number): number {
  return stableNotificationId(`${sourceId}@${at}`);
}

function toPermission(display: string | undefined): ReminderPermission {
  return display === 'granted' ? 'granted' : display === 'denied' ? 'denied' : 'prompt';
}

// --- the plan of a source ----------------------------------------------------------------------------------

function effectivePlan(source: RuleSource, settings: NotificationSettings): ReminderPlan | null {
  const user = source.userEditable === false ? undefined : settings.sources[source.id]?.plan;
  if (user) return user;
  try {
    return source.plan();
  } catch {
    return null;
  }
}

function sourceEnabled(settings: NotificationSettings, source: RuleSource): boolean {
  if (!settings.enabled) return false;
  return settings.sources[source.id]?.enabled ?? source.defaultEnabled ?? false;
}

export interface PlannedFire {
  source: RuleSource;
  fire: FireTime;
}

/** Every enabled source's fires in `[now, now + horizon)`, earliest first, at most `cap`. Pure. */
export function planFires(
  sources: RuleSource[],
  settings: NotificationSettings,
  now: number,
  timeZone: string,
  horizonDays = HORIZON_DAYS,
  cap = MAX_SCHEDULED,
): PlannedFire[] {
  const all: PlannedFire[] = [];
  for (const source of sources) {
    if (!sourceEnabled(settings, source)) continue;
    const plan = effectivePlan(source, settings);
    if (!plan) continue;
    for (const fire of expandPlan(plan, now, horizonDays * DAY_MS, timeZone, { seed: source.id })) all.push({ source, fire });
  }
  all.sort((a, b) => a.fire.at - b.fire.at || (a.source.id < b.source.id ? -1 : 1));
  return all.slice(0, cap);
}

// --- target (de)serialisation ------------------------------------------------------------------------------

export function targetFromExtra(extra: Record<string, unknown> | null | undefined): ReminderTarget | null {
  const t = extra?.target as ReminderTarget | undefined;
  if (!t || typeof t !== 'object') return null;
  if (t.kind === 'verse' && typeof t.verseId === 'number') return t;
  if (t.kind === 'route' && typeof t.route === 'string') return t;
  return null;
}

// --- the delivery ------------------------------------------------------------------------------------------

export interface NativeRemindersOptions {
  plugin?: LocalNotificationsLike | null;
  now?: () => number;
  timeZone?: () => string;
  horizonDays?: number;
  cap?: number;
  /** A notification was tapped: open the target (the host's `defaultNavigation().openTarget`). */
  openTarget?: (target: ReminderTarget) => void;
  /**
   * Content of one fire, bound ahead of time. Return `undefined` to fall back to `source.render`. The phone passes
   * a per-date verse-of-the-day renderer here, since the source's own `render` always answers "today".
   */
  renderFire?: (source: RuleSource, fire: FireTime) => Promise<NotificationContent | null | undefined>;
}

export interface NativeReminders extends ReminderDelivery {
  /** Recompute and replace the scheduled notifications (boot, resume, settings change). */
  reschedule(): Promise<number>;
}

export function createNativeReminders(opts: NativeRemindersOptions = {}): NativeReminders {
  const plugin = opts.plugin === undefined ? getLocalNotifications() : opts.plugin;
  const now = opts.now ?? Date.now;
  let sources: RuleSource[] = [];
  let settings: () => NotificationSettings = () => ({ enabled: false, sources: {} }) as NotificationSettings;
  let zone: () => string = opts.timeZone ?? (() => systemTimeZone());
  let permission: ReminderPermission = plugin ? 'prompt' : 'unsupported';
  let active = false;
  let chain: Promise<unknown> = Promise.resolve();

  const refreshPermission = async (): Promise<ReminderPermission> => {
    if (!plugin) return 'unsupported';
    try {
      permission = toPermission((await plugin.checkPermissions()).display);
    } catch {
      /* keep the last value */
    }
    return permission;
  };

  const cancelOwned = async (owner: string): Promise<void> => {
    if (!plugin) return;
    const { notifications } = await plugin.getPending();
    const ids = notifications.filter((n) => n.extra?.owner === owner).map((n) => ({ id: n.id }));
    if (ids.length) await plugin.cancel({ notifications: ids });
  };

  const doReschedule = async (): Promise<number> => {
    if (!plugin || !active) return 0;
    await cancelOwned(OWNER_RULES);
    if ((await refreshPermission()) !== 'granted') return 0;
    const t = now();
    const planned = planFires(sources, settings(), t, zone(), opts.horizonDays, opts.cap);
    const items: LocalNotificationItem[] = [];
    const seen = new Set<number>();
    for (const { source, fire } of planned) {
      let content: NotificationContent | null | undefined;
      try {
        content = await opts.renderFire?.(source, fire);
        if (content === undefined) {
          content = await source.render({ sourceId: source.id, fire, missed: false, count: 1, timeZone: zone() });
        }
      } catch {
        content = null;
      }
      if (!content) continue;
      const id = fireId(source.id, fire.at);
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({
        id,
        title: content.title,
        body: content.body,
        schedule: { at: new Date(fire.at), allowWhileIdle: false },
        extra: { owner: OWNER_RULES, sourceId: source.id, ...(content.target ? { target: content.target } : {}) },
      });
    }
    if (items.length) await plugin.schedule({ notifications: items });
    return items.length;
  };

  /** Reschedules run one at a time so a settings change during a resume cannot interleave. */
  const reschedule = (): Promise<number> => {
    const run = chain.then(doReschedule, doReschedule);
    chain = run.catch(() => undefined);
    return run.catch((err) => {
      console.warn('[NativeReminders] reschedule failed', err);
      return 0;
    });
  };

  let removeListeners: Array<() => void> = [];

  return {
    reschedule,
    async start(ctx) {
      if (!plugin) return;
      sources = ctx.sources;
      settings = ctx.settings;
      zone = opts.timeZone ?? ctx.timeZone;
      active = true;
      try {
        const handle = plugin.addListener('localNotificationActionPerformed', (e) => {
          const target = targetFromExtra(e.notification.extra);
          if (target) opts.openTarget?.(target);
        });
        removeListeners.push(() => { void Promise.resolve(handle).then((h) => (h as { remove?: () => void } | undefined)?.remove?.()); });
      } catch { /* listener unavailable */ }
      const onVisible = (): void => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') void reschedule();
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisible);
        removeListeners.push(() => document.removeEventListener('visibilitychange', onVisible));
      }
      await reschedule();
    },
    stop() {
      active = false;
      for (const r of removeListeners) r();
      removeListeners = [];
    },
    refresh() {
      return reschedule().then(() => undefined);
    },
    capabilities(): ReminderCapabilities {
      return { permission, whenClosed: plugin ? 'always' : 'never', actions: false } as ReminderCapabilities;
    },
    async requestPermission() {
      if (!plugin) return 'unsupported';
      try {
        permission = toPermission((await plugin.requestPermissions()).display);
      } catch {
        await refreshPermission();
      }
      if (permission === 'granted') void reschedule();
      return permission;
    },
    async sendTest(content) {
      if (!plugin || permission !== 'granted') return;
      await plugin.schedule({
        notifications: [{
          id: stableNotificationId(`test@${now()}`),
          title: content.title,
          body: content.body,
          schedule: { at: new Date(now() + 2000), allowWhileIdle: false },
          extra: { owner: 'test' },
        }],
      });
    },
  };
}

/** Structurally the same as core's `ReadingPlanReminderPort` / `PlanReminderRule` (not exported from core/browser). */
export interface PlanReminderRule {
  enrollmentId: string;
  planName: string;
  time: string;
  days: Weekday[];
}
export interface ReadingPlanReminderPort {
  readonly available: boolean;
  sync(rules: PlanReminderRule[]): Promise<void>;
}

// --- weekly reading-plan reminders (built now; wired when a phone reading-plan UI exists) ------------------

export interface NativeReadingPlanReminderOptions {
  plugin?: LocalNotificationsLike | null;
  /** Localized text for a rule's notification. Default: English. */
  text?: (rule: PlanReminderRule) => { title: string; body: string };
}

/** Capacitor `on.weekday` is 1 (Sunday) to 7 (Saturday); core's `Weekday` is 0 (Sunday) to 6. */
export function capacitorWeekday(day: number): number {
  return day + 1;
}

export class NativeReadingPlanReminderPort implements ReadingPlanReminderPort {
  private readonly plugin: LocalNotificationsLike | null;
  private readonly text: (rule: PlanReminderRule) => { title: string; body: string };

  constructor(opts: NativeReadingPlanReminderOptions = {}) {
    this.plugin = opts.plugin === undefined ? getLocalNotifications() : opts.plugin;
    this.text = opts.text ?? ((r) => ({ title: r.planName, body: `Time for today's reading in ${r.planName}.` }));
  }

  get available(): boolean {
    return this.plugin !== null;
  }

  async sync(rules: PlanReminderRule[]): Promise<void> {
    const plugin = this.plugin;
    if (!plugin) return;
    const { notifications } = await plugin.getPending();
    const old = notifications.filter((n) => n.extra?.owner === OWNER_PLAN).map((n) => ({ id: n.id }));
    if (old.length) await plugin.cancel({ notifications: old });
    const items: LocalNotificationItem[] = [];
    for (const rule of rules) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(rule.time);
      if (!m) continue;
      const hour = Number(m[1]);
      const minute = Number(m[2]);
      if (hour > 23 || minute > 59) continue;
      const { title, body } = this.text(rule);
      for (const day of new Set<number>(rule.days)) {
        items.push({
          id: stableNotificationId(`plan:${rule.enrollmentId}:${day}`),
          title,
          body,
          schedule: { on: { weekday: capacitorWeekday(day), hour, minute }, allowWhileIdle: false },
          extra: { owner: OWNER_PLAN, enrollmentId: rule.enrollmentId, target: { kind: 'route', route: 'reading-plan/today' } },
        });
      }
    }
    if (items.length) await plugin.schedule({ notifications: items });
  }
}
