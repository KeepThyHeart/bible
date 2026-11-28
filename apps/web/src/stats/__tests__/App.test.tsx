import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/preact';
import { App } from '../App';
import { createMockApi } from '../mockApi';
import { createApi } from '../api';
import { BarChart } from '../components/BarChart';

afterEach(() => cleanup());

describe('dashboard against the mock API', () => {
  it('shows header, note, KPIs with deltas and the footer attribution', async () => {
    render(<App api={createMockApi()} />);
    await screen.findByText('Unique visitors (sum of daily)');
    expect(screen.getByText('Usage stats')).toBeTruthy();
    expect(screen.getByText(/bible\.example\.org · operator view · aggregates only/)).toBeTruthy();
    expect(screen.getByText('All figures are daily totals. No IPs, visitor IDs or search text are stored.')).toBeTruthy();
    for (const l of ['Yesterday', '7 days', '30 days', '90 days', 'Custom…']) expect(screen.getByRole('button', { name: l })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/vs previous 30 days/).length).toBe(4));
    expect(screen.getByTestId('range-text').textContent).toBe('Oct 29 – Nov 27, 2026');
    expect(screen.getByTestId('today-note').textContent).toMatch(/Today is not shown/);
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    const link = screen.getByRole('link', { name: 'IP Geolocation by DB-IP' }) as HTMLAnchorElement;
    expect(link.href).toContain('https://db-ip.com');
    // compare off hides the deltas
    fireEvent.click(screen.getByLabelText('Compare to previous period'));
    await waitFor(() => expect(screen.queryAllByText(/vs previous/).length).toBe(0));
  });

  it('draws a y-axis with round ticks and an exact-count tooltip', async () => {
    const { container } = render(<App api={createMockApi()} />);
    await screen.findByText('Unique visitors (sum of daily)');
    await waitFor(() => expect(container.querySelectorAll('.chart .cbar').length).toBe(30));
    const ticks = [...container.querySelectorAll('.yaxis span')].map((s) => s.textContent);
    expect(ticks[ticks.length - 1]).toBe('0');
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    expect(container.querySelector('.prevline path')).toBeTruthy();
    fireEvent.mouseEnter(container.querySelectorAll('.chart .cbar')[3]);
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toMatch(/visitors/);
    expect(tip.textContent).toMatch(/Previous period: \d/);
  });

  it('drills World > United States > Texas with breadcrumbs, then back', async () => {
    const { container } = render(<App api={createMockApi()} />);
    const g = within(await screen.findByRole('region', { name: 'Where visitors are' }));
    await g.findByText('United States');
    expect(g.getByText('Country')).toBeTruthy();
    expect(container.querySelectorAll('path.shape').length).toBeGreaterThan(100);
    fireEvent.click(g.getByText('United States'));
    await g.findByText('Texas');
    expect(g.getByText('State')).toBeTruthy();
    expect(container.querySelector('.map')?.getAttribute('data-kind')).toBe('us-states');
    expect(container.querySelectorAll('path.shape').length).toBeGreaterThan(40);
    const nav = within(g.getByRole('navigation', { name: 'Drill-down' }));
    expect(nav.getByRole('button', { name: 'World' })).toBeTruthy();
    fireEvent.click(g.getByText('Texas'));
    await g.findByText('Houston');
    expect(g.getByText('City')).toBeTruthy();
    expect(container.querySelectorAll('circle.marker').length).toBe(5);
    expect(nav.getByRole('button', { name: 'United States' })).toBeTruthy();
    fireEvent.click(nav.getByRole('button', { name: 'World' }));
    await g.findByText('Canada');
    expect(g.getByText('Country')).toBeTruthy();
  });

  it('explains restricted countries instead of drilling, and shows the tag tooltips', async () => {
    const { container } = render(<App api={createMockApi()} />);
    const g = within(await screen.findByRole('region', { name: 'Where visitors are' }));
    const nigeria = await g.findByText('Nigeria');
    expect(container.querySelector('path.restricted')).toBeTruthy();
    const tags = g.getAllByText('Country only');
    expect(tags[0].getAttribute('title')).toBe('Restricted country: region and city are never recorded.');
    expect(g.getByText('Unknown', { selector: '.tag' }).getAttribute('title')).toBe('The GeoIP data had no location for these visitors.');
    fireEvent.click(nigeria);
    const status = await g.findByRole('status');
    expect(status.textContent).toMatch(/Nigeria is a restricted country/);
    expect(g.getByText('Restricted country: only the country is ever collected.')).toBeTruthy();
    expect(g.getByText('Country only (restricted)')).toBeTruthy();
  });

  it('says region shapes exist for the US only, and still lists regions', async () => {
    const { container } = render(<App api={createMockApi()} />);
    const g = within(await screen.findByRole('region', { name: 'Where visitors are' }));
    fireEvent.click(await g.findByText('United Kingdom'));
    await g.findByText('England');
    expect(g.getByText('Region shapes are available for the United States.')).toBeTruthy();
    expect(container.querySelector('.map')?.getAttribute('data-kind')).toBe('outline');
    expect(container.querySelectorAll('path.shape').length).toBe(1);
  });

  it('shows passages, panels and setup; the country filter reloads the heat map', async () => {
    const { container } = render(<App api={createMockApi()} />);
    await screen.findByText('Passages read');
    await screen.findByText('John 3');
    expect(container.querySelectorAll('.book').length).toBe(66);
    expect(screen.getByText('Searches by type')).toBeTruthy();
    expect(screen.getByText('counts only, never the text')).toBeTruthy();
    expect(screen.getByText('Translations read')).toBeTruthy();
    expect(screen.getByText('Features used')).toBeTruthy();
    expect(screen.getByText("Visitors' setup")).toBeTruthy();
    expect(screen.getByText('Referring sites (domain only)')).toBeTruthy();
    expect(screen.getByText('google.com')).toBeTruthy();
    const sel = screen.getByLabelText('Country filter for passages') as HTMLSelectElement;
    await waitFor(() => expect([...sel.options].some((o) => o.value === 'US')).toBe(true));
    expect([...sel.options].some((o) => o.value === 'NG')).toBe(false); // restricted: no per-country data
    const before = screen.getByText('John 3').parentElement!.textContent;
    fireEvent.change(sel, { target: { value: 'US' } });
    await waitFor(() => expect(screen.getByText('John 3').parentElement!.textContent).not.toBe(before));
    // every table has an export button
    expect(container.querySelectorAll('[data-export]').length).toBeGreaterThanOrEqual(8);
  });

  it('custom range shows two date inputs', async () => {
    render(<App api={createMockApi()} />);
    await screen.findByText('Unique visitors (sum of daily)');
    fireEvent.click(screen.getByRole('button', { name: 'Custom…' }));
    expect(screen.getByLabelText('From date')).toBeTruthy();
    expect(screen.getByLabelText('To date')).toBeTruthy();
  });

  it('sign out returns to the sign-in view', async () => {
    render(<App api={createMockApi()} />);
    await screen.findByText('Unique visitors (sum of daily)');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByText('Operator token');
    expect(screen.getByRole('button', { name: 'Open dashboard' })).toBeTruthy();
  });
});

describe('sign-in against fetch', () => {
  const resp = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('401 session shows the form; 401 login says Sign-in failed; 429 says wait', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    let loginStatus = 401;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      if (url.endsWith('/session')) return resp(401, { error: 'x' });
      if (url.endsWith('/login')) return resp(loginStatus);
      return resp(404);
    }) as unknown as typeof fetch;
    render(<App api={createApi('/stats/api', f)} />);
    const input = (await screen.findByLabelText('Operator token')) as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'wrong-token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open dashboard' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Sign-in failed');
    const login = calls.find(([u]) => u.endsWith('/login'))!;
    expect(login[1]?.method).toBe('POST');
    expect(login[1]?.credentials).toBe('same-origin');
    expect(JSON.parse(login[1]!.body as string)).toEqual({ token: 'wrong-token' });
    loginStatus = 429;
    fireEvent.input(screen.getByLabelText('Operator token'), { target: { value: 'again-token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open dashboard' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Too many attempts, try again in a minute'));
  });

  it('a 401 on a data call sends the operator back to sign-in', async () => {
    const f = vi.fn(async (url: string) => {
      if (url.endsWith('/session')) return resp(200, { ok: true, site: 's', k: 10, today: '2026-11-28' });
      return resp(401);
    }) as unknown as typeof fetch;
    render(<App api={createApi('/stats/api', f)} />);
    await screen.findByText('Operator token');
  });
});

describe('api base and range', () => {
  it('defaults the API base from BASE_URL', async () => {
    const urls: string[] = [];
    const f = vi.fn(async (url: string) => { urls.push(url); return new Response('{}', { status: 401 }); }) as unknown as typeof fetch;
    await createApi(undefined, f).session();
    expect(urls[0]).toBe(`${import.meta.env.BASE_URL.replace(/\/?$/, '/')}stats/api/session`);
  });

  it('limits custom dates to yesterday and shows the clamped range', async () => {
    render(<App api={createMockApi()} />);
    await screen.findByText('Unique visitors (sum of daily)');
    fireEvent.click(screen.getByRole('button', { name: 'Custom…' }));
    expect((screen.getByLabelText('To date') as HTMLInputElement).max).toBe('2026-11-27');
    const api = createMockApi();
    const s = await api.summary({ from: '2026-11-20', to: '2026-11-28', compare: false });
    expect(s.range.to).toBe('2026-11-27');
  });
});

describe('BarChart', () => {
  it('without compare there is no previous line or previous tooltip row', () => {
    const { container } = render(
      <BarChart unit="visitors" showPrev={false} points={[{ label: 'a', title: 'A', value: 5, prev: 3 }, { label: 'b', title: 'B', value: 9, prev: 4 }]} />,
    );
    expect(container.querySelector('.prevline')).toBeNull();
    fireEvent.mouseEnter(container.querySelectorAll('.cbar')[1]);
    expect(container.querySelector('.tip')?.textContent).toBe('B9 visitors');
    expect([...container.querySelectorAll('.yaxis span')].map((s) => s.textContent)).toEqual(['12', '8', '4', '0']);
  });
});
