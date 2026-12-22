/**
 * The web verse of the day follows the UI language: a Bible in es / pt-BR / ru /
 * zh-Hans is asked for by name when installed; otherwise the plain request (the
 * server's default Bible) is used, as is the fallback if the named one is refused.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServerProviders } from './ServerDataProvider';
import { settingsStore } from '../stores/settingsStore';

const VOTD = { book: 43, chapter: 3, verse: 16, text: 't', text_html: 't', module: 'X' };

describe('ServerDataProvider.getVerseOfTheDay', () => {
  const urls: string[] = [];
  let failNamed = false;

  beforeEach(() => {
    urls.length = 0;
    failNamed = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(String(url));
      if (failNamed && String(url).includes('module=')) return new Response('nope', { status: 404 });
      return new Response(JSON.stringify(VOTD), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks for the UI-language Bible by name when one is installed', async () => {
    vi.spyOn(settingsStore, 'getUiLanguageBible').mockReturnValue('Synodal');
    await createServerProviders('http://x').bible.getVerseOfTheDay();
    expect(urls.at(-1)).toBe('http://x/api/bible/votd?module=Synodal');
  });

  it('sends the plain request when there is no UI-language Bible', async () => {
    vi.spyOn(settingsStore, 'getUiLanguageBible').mockReturnValue(undefined);
    await createServerProviders('http://x').bible.getVerseOfTheDay();
    expect(urls).toEqual(['http://x/api/bible/votd']);
  });

  it('falls back to the plain request when the server refuses the named Bible', async () => {
    failNamed = true;
    vi.spyOn(settingsStore, 'getUiLanguageBible').mockReturnValue('Synodal');
    const data = await createServerProviders('http://x').bible.getVerseOfTheDay();
    expect(data.verse).toBe(16);
    expect(urls.at(-1)).toBe('http://x/api/bible/votd');
  });
});
