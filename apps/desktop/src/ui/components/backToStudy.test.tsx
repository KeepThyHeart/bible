import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../contexts/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../config/appConfig', () => ({ getProductName: () => 'Keep Thy Heart Bible Reader' }));

import { addAppBinding, appHost, appRegistry, isOutsideStudy, showStudy } from '../apps/appHost';
import { AppWordmark } from './AppWordmark';

const lifecycle = { keepAlive: 'always', restore: 'reopen' } as const;

beforeAll(async () => {
  for (const id of ['study', 'other']) {
    appRegistry.register(
      { id, title: { key: id, fallback: id }, icon: { kind: 'builtin', name: 'app' }, order: 0, lifecycle },
      { kind: 'builtin', moduleId: id },
    );
    addAppBinding({ id, load: async () => ({ View: () => null }) });
  }
});

afterEach(async () => {
  await appHost.activate('study');
});

describe('getting back to the Bible', () => {
  it('showStudy brings Study forward from another app', async () => {
    await appHost.activate('other');
    expect(isOutsideStudy()).toBe(true);
    await showStudy();
    expect(appHost.getSnapshot().activeId).toBe('study');
    expect(isOutsideStudy()).toBe(false);
  });

  it('the wordmark is a button, named after the product, that opens Study', async () => {
    await appHost.activate('other');
    render(<AppWordmark />);
    const button = screen.getByRole('button', { name: 'Keep Thy Heart Bible Reader' });
    // A native button: Tab reaches it, Enter and Space click it.
    expect(button.tagName).toBe('BUTTON');
    await act(async () => { fireEvent.click(button); });
    expect(appHost.getSnapshot().activeId).toBe('study');
  });
});
