import { describe, it, expect, vi } from 'vitest';

vi.mock('../../stores/bibleStore', () => ({ bibleStore: { navigateTo: vi.fn(async () => {}), getVerseOfTheDay: vi.fn(async () => null) } }));
vi.mock('../../i18n', () => ({ default: { t: (k: string) => k, language: 'en', on: vi.fn(), off: vi.fn() } }));

import { setReminderDelivery, startWebReminders, getWebReminders, type ReminderDelivery } from './webReminders';

function fakeDelivery(): ReminderDelivery & { starts: number; stops: number } {
  const d = {
    starts: 0,
    stops: 0,
    start: vi.fn(async () => { d.starts++; }),
    stop: vi.fn(() => { d.stops++; }),
    refresh: vi.fn(async () => {}),
    capabilities: () => ({ permission: 'granted' as const, whenClosed: 'always' as never, actions: false }),
    requestPermission: vi.fn(async () => 'granted' as const),
    sendTest: vi.fn(async () => {}),
  };
  return d as never;
}

describe('setReminderDelivery after boot', () => {
  it('starts the host on the native delivery when it arrives after boot skipped an unsupported WebView', async () => {
    await startWebReminders(); // no Notification API, no delivery yet: skipped
    const d = fakeDelivery();
    setReminderDelivery(d);
    await getWebReminders().start();
    expect(d.starts).toBe(1);
  });

  it('restarts a host that already started when a different delivery is installed', async () => {
    const second = fakeDelivery();
    setReminderDelivery(second);
    await getWebReminders().start();
    expect(second.starts).toBe(1);
    setReminderDelivery(null);
  });
});
