/** The web-app link that carries a followed plan to a phone (the "Listen on phone" dialog). */
import { ReadingPlans } from '@bible/core/browser';
import { getWebAppUrl } from '../../../config/appConfig';

export interface PhoneLink {
  /** The plan day the phone goes on from. */
  day: number;
  /** Null when the day does not fit in a QR code. */
  link: ReadingPlans.PlanLinkResult | null;
}

/** Null when there is nothing to open: the plan is finished, or this build names no web app. */
export function phoneLinkFor(detail: ReadingPlans.EnrollmentDetail, name: string, todayIso: ReadingPlans.IsoDate): PhoneLink | null {
  const base = getWebAppUrl();
  // The day in focus stays the same until tomorrow once it is read: the phone goes on with the next one not read.
  const unread = detail.today.dayDone ? detail.statuses.findIndex((s) => s !== 'done') + 1 : 0;
  const day = detail.today.completed ? null : unread || ReadingPlans.focusDay(detail.today);
  if (!base || day === null) return null;
  const { enrollment, plan } = detail;
  // On a rest day nothing is scheduled: the schedule still stands at the last reading day's.
  const today = detail.today.scheduledToday ?? ReadingPlans.scheduledDay(enrollment, todayIso);
  return { day, link: ReadingPlans.buildPlanLink({ base, plan, enrollment, name, day, today }) };
}
