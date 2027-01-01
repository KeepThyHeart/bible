// @vitest-environment node
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { resolveAppConfig, toRendererAppConfig, isRemoteSemanticConfigured, DEFAULT_REMOTE_SEMANTIC_URL, DEFAULT_WEB_APP_URL } from './appConfig';

const KEYS = ['BIBLE_REMOTE_SEMANTIC_URL', 'BIBLE_REMOTE_SEMANTIC_API_KEY', 'BIBLE_WEB_APP_URL'];
// The suite may run under an environment that sets these (the e2e runs export BIBLE_REMOTE_SEMANTIC_URL=none):
// start from a clean slate, and put the original values back afterwards.
const original: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of KEYS) { original[k] = process.env[k]; delete process.env[k]; } });
afterEach(() => { for (const k of KEYS) { if (original[k] === undefined) delete process.env[k]; else process.env[k] = original[k]; } });

describe('appConfig remoteSemantic (task 0190)', () => {
  it('defaults to the hosted service, with no key', () => {
    const c = resolveAppConfig();
    expect(c.remoteSemantic).toEqual({ url: DEFAULT_REMOTE_SEMANTIC_URL, apiKey: '' });
    expect(DEFAULT_REMOTE_SEMANTIC_URL).toBe('https://search.bible.keepthyheart.com');
    expect(isRemoteSemanticConfigured(c)).toBe(true);
  });

  it('`none` opts the build out', () => {
    process.env.BIBLE_REMOTE_SEMANTIC_URL = 'none';
    process.env.BIBLE_REMOTE_SEMANTIC_API_KEY = 'k';
    const c = resolveAppConfig();
    expect(c.remoteSemantic).toEqual({ url: '', apiKey: '' });
    expect(isRemoteSemanticConfigured(c)).toBe(false);
  });

  it('reads the url and key from the environment', () => {
    process.env.BIBLE_REMOTE_SEMANTIC_URL = ' https://search.example.org/ ';
    process.env.BIBLE_REMOTE_SEMANTIC_API_KEY = 'k-123';
    const c = resolveAppConfig();
    expect(c.remoteSemantic).toEqual({ url: 'https://search.example.org/', apiKey: 'k-123' });
    expect(isRemoteSemanticConfigured(c)).toBe(true);
  });

  it('ignores a url that is not http(s), together with its key', () => {
    for (const bad of ['ftp://x.example', 'file:///etc/passwd', 'search.example.org', 'javascript:alert(1)', 'https://']) {
      process.env.BIBLE_REMOTE_SEMANTIC_URL = bad;
      process.env.BIBLE_REMOTE_SEMANTIC_API_KEY = 'k';
      expect(resolveAppConfig().remoteSemantic).toEqual({ url: '', apiKey: '' });
    }
  });

  it('accepts a localhost http url (dev / e2e stub)', () => {
    process.env.BIBLE_REMOTE_SEMANTIC_URL = 'http://127.0.0.1:8765';
    expect(resolveAppConfig().remoteSemantic.url).toBe('http://127.0.0.1:8765');
  });
});

describe('appConfig webAppUrl', () => {
  it('defaults to the public web app and reaches the renderer', () => {
    expect(DEFAULT_WEB_APP_URL).toBe('https://bible.keepthyheart.com');
    expect(toRendererAppConfig(resolveAppConfig()).webAppUrl).toBe(DEFAULT_WEB_APP_URL);
  });
  it.each([
    [' https://bible.example.org/read ', 'https://bible.example.org/read'], ['http://localhost:3000', 'http://localhost:3000'],
    ['', DEFAULT_WEB_APP_URL], ['none', ''], ['NONE', ''], ['javascript:alert(1)', ''], ['bible.example.org', ''],
  ])('%j gives %j', (value, url) => {
    process.env.BIBLE_WEB_APP_URL = value;
    expect(resolveAppConfig().webAppUrl).toBe(url);
  });
});

describe('the API key does not cross the preload bridge', () => {
  it('toRendererAppConfig blanks url and key and keeps the rest', () => {
    process.env.BIBLE_REMOTE_SEMANTIC_URL = 'https://search.example.org';
    process.env.BIBLE_REMOTE_SEMANTIC_API_KEY = 'secret-key';
    const full = resolveAppConfig();
    const forRenderer = toRendererAppConfig(full);
    expect(JSON.stringify(forRenderer)).not.toContain('secret-key');
    expect(JSON.stringify(forRenderer)).not.toContain('search.example.org');
    expect(forRenderer.productName).toBe(full.productName);
  });

  it('the preload exposes appConfig only through toRendererAppConfig', () => {
    const src = readFileSync(resolve(__dirname, '../preload.ts'), 'utf8');
    expect(src).toMatch(/appConfig:\s*toRendererAppConfig\(APP_CONFIG\)/);
    expect(src).not.toMatch(/appConfig:\s*APP_CONFIG\b/);
  });

  it('the remote-search defines are injected into the main bundle only', () => {
    const src = readFileSync(resolve(__dirname, '../../electron.vite.config.ts'), 'utf8');
    const base = src.slice(src.indexOf('const APP_CONFIG_DEFINES'), src.indexOf('const MAIN_ONLY_DEFINES'));
    expect(base).not.toContain('REMOTE_SEMANTIC');
    expect(src.match(/\.\.\.MAIN_ONLY_DEFINES/g)).toHaveLength(1);
  });
});
