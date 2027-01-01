/**
 * The Reading Plans module's code (lazy chunk), active once a plan is opened or one is already followed here:
 * - marks readings as the player reads them (`trackListening`);
 * - the "Continue: Day 48" card on Home;
 * - the strip in the reader after a day has been listened to (and while listening is being started).
 */
import './plans.scss';
import type { FeatureModuleContext } from '@bible/core/browser';
import { homeItems, readerTransport, studyLayoutItems } from '../../host/slots';
import { HomePlanCard } from './components/HomePlanCard';
import { DesktopPlanStrip, PhonePlanStrip } from './components/PlanStrip';
import { trackListening } from './listening';

export async function activate(ctx: FeatureModuleContext): Promise<void> {
  ctx.subscriptions.push(
    { dispose: trackListening() },
    homeItems.register(HomePlanCard),
    readerTransport.register(DesktopPlanStrip),
    studyLayoutItems.register({ layout: 'phone', placement: 'dock', Component: PhonePlanStrip }),
  );
}
