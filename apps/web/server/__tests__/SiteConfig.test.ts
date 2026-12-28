import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { SiteConfig } from '../SiteConfig';

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'siteconfig-test-'));
}

describe('SiteConfig', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = createTempDir();
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  // ── Unified config loading ──────────────────────────────────────

  describe('unified site-config.json', () => {
    it('loads auth config', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        auth: { enabled: false, passwordHash: 'abc:def' },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.auth.enabled).toBe(false);
      expect(config.auth.passwordHash).toBe('abc:def');
    });

    describe('explore.testingKey', () => {
      const write = (explore: unknown) => writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ explore }));

      it('is empty (off) when absent, empty or not a string', () => {
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({}));
        expect(new SiteConfig(tempDir).explore.testingKey).toBe('');
        write({ testingKey: '' });
        expect(new SiteConfig(tempDir).explore.testingKey).toBe('');
        write({ testingKey: 12 });
        expect(new SiteConfig(tempDir).explore.testingKey).toBe('');
      });

      it('is the configured key, trimmed, and never part of the client config', () => {
        write({ testingKey: '  open-sesame ' });
        const config = new SiteConfig(tempDir);
        expect(config.explore.testingKey).toBe('open-sesame');
        expect(JSON.stringify(config.getClientConfig())).not.toContain('open-sesame');
      });
    });

    describe('features.pwa', () => {
      const write = (features: object) =>
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ features }));
      afterEach(() => { delete process.env.FEATURE_PWA; });

      it('is off by default and is always reported to the client', () => {
        write({});
        const config = new SiteConfig(tempDir);
        expect(config.features.pwa).toBe(false);
        expect(config.getClientConfig().pwaEnabled).toBe(false);
      });

      it('turns on only when set to true', () => {
        write({ pwa: true });
        const config = new SiteConfig(tempDir);
        expect(config.features.pwa).toBe(true);
        expect(config.getClientConfig().pwaEnabled).toBe(true);
      });

      it('is overridden by FEATURE_PWA', () => {
        write({ pwa: true });
        process.env.FEATURE_PWA = '0';
        expect(new SiteConfig(tempDir).features.pwa).toBe(false);
        write({});
        process.env.FEATURE_PWA = '1';
        expect(new SiteConfig(tempDir).features.pwa).toBe(true);
      });

      it('reports the update mode only when it is prompt and the PWA is on', () => {
        write({ pwa: true, pwaUpdate: 'prompt' });
        expect(new SiteConfig(tempDir).getClientConfig().pwaUpdate).toBe('prompt');
        write({ pwa: true });
        expect(new SiteConfig(tempDir).getClientConfig().pwaUpdate).toBeUndefined();
        write({ pwaUpdate: 'prompt' });
        expect(new SiteConfig(tempDir).getClientConfig().pwaUpdate).toBeUndefined();
      });
    });

    it('loads features', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        features: { tagGraph: true, semanticSearch: true },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.features.tagGraph).toBe(true);
      expect(config.features.semanticSearch).toBe(true);
    });

    it('caches translations in the browser unless told not to', () => {
      // Off means the client never pulls a lite copy of a translation. Worth
      // having for a metered deployment, and what the e2e fixture sets.
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({}));
      expect(new SiteConfig(tempDir).features.offlineAutoDownload).toBe(true);
      expect(new SiteConfig(tempDir).getClientConfig().offlineAutoDownload).toBeUndefined();

      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        features: { offlineAutoDownload: false },
      }));
      expect(new SiteConfig(tempDir).features.offlineAutoDownload).toBe(false);
      expect(new SiteConfig(tempDir).getClientConfig().offlineAutoDownload).toBe(false);
    });

    it('loads modules', () => {
      const modules = {
        about: 'Test app',
        bibles: { modules: { KJV: { active: true } }, sections: [] },
      };
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ modules }));
      const config = new SiteConfig(tempDir);
      expect(config.modules?.about).toBe('Test app');
      expect(config.modules?.bibles?.modules.KJV.active).toBe(true);
    });

    it('falls back to settings.json for modules when the unified config omits them', () => {
      // A partial site-config.json (auth only) must not blank out module visibility.
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        auth: { passwordHash: 'abc:def' },
      }));
      writeFileSync(join(tempDir, 'settings.json'), JSON.stringify({
        about: 'Legacy about',
        bibles: { modules: { KJV: { active: true } }, sections: [] },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.modules?.about).toBe('Legacy about');
      expect(config.modules?.bibles?.modules.KJV.active).toBe(true);
      // Unified auth still wins.
      expect(config.auth.passwordHash).toBe('abc:def');
    });

    it('prefers unified modules over settings.json when both exist', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        modules: { about: 'Unified about', bibles: { modules: {}, sections: [] } },
      }));
      writeFileSync(join(tempDir, 'settings.json'), JSON.stringify({
        about: 'Legacy about',
        bibles: { modules: { KJV: { active: true } }, sections: [] },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.modules?.about).toBe('Unified about');
      expect(config.modules?.bibles?.modules.KJV).toBeUndefined();
    });

    it('loads commentary popularity', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        commentaryPopularity: { MHC: 0, Barnes: 1 },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.commentaryPopularity).toEqual({ MHC: 0, Barnes: 1 });
    });

    it('loads offline config', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        offline: { staleDays: 30 },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.offline.staleDays).toBe(30);
    });

    it('loads search config', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        search: { hybrid: true, minScore: 0.3, pipelineConfigPath: 'custom.json' },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.search.hybrid).toBe(true);
      expect(config.search.minScore).toBe(0.3);
      expect(config.search.pipelineConfigPath).toBe('custom.json');
    });

    it('loads UI config', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        ui: { defaultTheme: 'dark', visibleThemes: ['light', 'dark'] },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.ui.defaultTheme).toBe('dark');
      expect(config.ui.visibleThemes).toEqual(['light', 'dark']);
    });

    it('loads repoUrl', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        repoUrl: 'https://github.com/example/bible',
      }));
      const config = new SiteConfig(tempDir);
      expect(config.repoUrl).toBe('https://github.com/example/bible');
    });

    it('loads docsUrl', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        docsUrl: 'https://docs.example.com/',
      }));
      const config = new SiteConfig(tempDir);
      expect(config.docsUrl).toBe('https://docs.example.com/');
    });
  });

  // ── Defaults ────────────────────────────────────────────────────

  describe('defaults', () => {
    it('returns sensible defaults with empty config', () => {
      writeFileSync(join(tempDir, 'site-config.json'), '{}');
      const config = new SiteConfig(tempDir);
      expect(config.auth.enabled).toBe(true);
      expect(config.auth.passwordHash).toBeUndefined();
      expect(config.features.tagGraph).toBe(false);
      expect(config.features.semanticSearch).toBe(false);
      expect(config.isEnabled('genealogy')).toBe(false);
      expect(config.modules).toBeNull();
      expect(config.commentaryPopularity).toBeUndefined();
      expect(config.offline.staleDays).toBe(15);
      expect(config.search.hybrid).toBe(false);
      expect(config.search.minScore).toBe(0.15);
      expect(config.search.pipelineConfigPath).toBe('search-pipeline.json');
      expect(config.repoUrl).toBe('');
    });
  });

  // ── Genealogy flag ──────────────────────────────────────────────

  describe('features.genealogy', () => {
    const load = (features: Record<string, boolean>) => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ features }));
      return new SiteConfig(tempDir);
    };

    it('is on when genealogy and tagGraph are both true', () => {
      const config = load({ tagGraph: true, genealogy: true });
      expect(config.isEnabled('genealogy')).toBe(true);
      expect((config.getClientConfig().features as Record<string, boolean>).genealogy).toBe(true);
    });

    it('is off when tagGraph is false, even if genealogy is true', () => {
      const config = load({ tagGraph: false, genealogy: true });
      expect(config.isEnabled('genealogy')).toBe(false);
      expect((config.getClientConfig().features as Record<string, boolean>).genealogy).toBe(false);
    });

    it('is off by default when tagGraph is true', () => {
      expect(load({ tagGraph: true }).isEnabled('genealogy')).toBe(false);
    });
  });

  // ── Legacy fallback ─────────────────────────────────────────────

  describe('legacy fallback', () => {
    it('loads from server-config.json when site-config.json missing', () => {
      writeFileSync(join(tempDir, 'server-config.json'), JSON.stringify({
        noAuth: true,
        showTagGraph: true,
        repoUrl: 'https://example.com',
        staleDays: 20,
        sitePasswordHash: 'legacy:hash',
      }));
      const config = new SiteConfig(tempDir);
      expect(config.auth.enabled).toBe(false);
      expect(config.auth.passwordHash).toBe('legacy:hash');
      expect(config.features.tagGraph).toBe(true);
      expect(config.repoUrl).toBe('https://example.com');
      expect(config.offline.staleDays).toBe(20);
    });

    it('loads from settings.json when site-config.json missing', () => {
      writeFileSync(join(tempDir, 'settings.json'), JSON.stringify({
        about: 'Legacy about',
        bibles: { modules: { ASV: { active: true } }, sections: [] },
      }));
      const config = new SiteConfig(tempDir);
      expect(config.modules?.about).toBe('Legacy about');
      expect(config.modules?.bibles?.modules.ASV.active).toBe(true);
    });

    it('returns null modules when no config files exist', () => {
      const config = new SiteConfig(tempDir);
      expect(config.modules).toBeNull();
      expect(config.auth.enabled).toBe(true);
    });
  });

  // ── Feature flags (task 0087) ───────────────────────────────────

  describe('feature flags', () => {
    const write = (features: unknown) =>
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ features }));

    afterEach(() => {
      delete process.env.BIBLE_FEATURE_FLAGS;
      vi.unstubAllEnvs();
    });

    it('answers isEnabled from site config over the declared defaults', () => {
      write({ audio: true, pwa: false, tagGraph: true, genealogy: true });
      const config = new SiteConfig(tempDir);
      expect(config.isEnabled('audio')).toBe(true);
      expect(config.isEnabled('pwa')).toBe(false);
      expect(config.isEnabled('timeline')).toBe(false);
      expect(config.isEnabled('genealogy')).toBe(true); // tagGraph is on
      expect(config.isEnabled('offlineAutoDownload')).toBe(true);
    });

    it('agrees with the legacy typed accessors', () => {
      write({ tagGraph: true, offlineDownloads: true });
      const config = new SiteConfig(tempDir);
      for (const key of ['tagGraph', 'semanticSearch', 'pwa', 'offlineDownloads', 'offlineAutoDownload'] as const) {
        expect(config.isEnabled(key)).toBe(config.features[key]);
      }
    });

    it('sends every resolved flag to the client', () => {
      write({ audio: true });
      const client = new SiteConfig(tempDir).getClientConfig() as { features: Record<string, boolean> };
      expect(client.features.audio).toBe(true);
      expect(client.features.offlineAutoDownload).toBe(true);
      expect(client.features.timeline).toBe(false);
    });

    it('takes a dev override from BIBLE_FEATURE_FLAGS outside production', () => {
      write({});
      process.env.BIBLE_FEATURE_FLAGS = 'audio,-pwa';
      vi.stubEnv('NODE_ENV', 'development');
      const config = new SiteConfig(tempDir);
      expect(config.isEnabled('audio')).toBe(true);
      expect(config.isEnabled('pwa')).toBe(false);
    });

    it('ignores BIBLE_FEATURE_FLAGS in production', () => {
      write({});
      process.env.BIBLE_FEATURE_FLAGS = 'audio,-offlineAutoDownload';
      vi.stubEnv('NODE_ENV', 'production');
      const config = new SiteConfig(tempDir);
      expect(config.isEnabled('audio')).toBe(false);
      expect(config.isEnabled('offlineAutoDownload')).toBe(true);
    });
  });

  // ── getClientConfig ─────────────────────────────────────────────

  describe('getClientConfig', () => {
    it('excludes password hash from client config', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        auth: { enabled: true, passwordHash: 'secret:hash', password: 'plain' },
        features: { tagGraph: true },
        repoUrl: 'https://example.com',
      }));
      const config = new SiteConfig(tempDir);
      const client = config.getClientConfig();
      expect(client.showTagGraph).toBe(true);
      expect(client.repoUrl).toBe('https://example.com');
      expect(client).not.toHaveProperty('auth');
      expect(client).not.toHaveProperty('passwordHash');
    });

    it('sends docsUrl only when one is configured', () => {
      // Absent means "no docs site" — the Help dialog must render nothing
      // rather than a dead link, so the key has to be missing, not empty.
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        docsUrl: 'https://docs.example.com/',
      }));
      expect(new SiteConfig(tempDir).getClientConfig().docsUrl).toBe('https://docs.example.com/');

      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ docsUrl: '' }));
      expect(new SiteConfig(tempDir).getClientConfig()).not.toHaveProperty('docsUrl');

      writeFileSync(join(tempDir, 'site-config.json'), '{}');
      expect(new SiteConfig(tempDir).getClientConfig()).not.toHaveProperty('docsUrl');
    });

    describe('audio', () => {
      const voice = { id: 'v1', label: 'V', language: 'en', files: ['a.onnx'] };

      it('is off by default: no client block, no CSP origins', () => {
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({}));
        const config = new SiteConfig(tempDir);
        expect(config.features.audio).toBe(false);
        expect(config.getClientConfig()).not.toHaveProperty('audio');
        expect(config.audio.externalOrigins).toEqual([]);
      });

      it('sends the normalized block when switched on, with same-origin defaults', () => {
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ features: { audio: true } }));
        const config = new SiteConfig(tempDir);
        expect(config.getClientConfig().audio).toEqual({ base: '/audio', recorded: true, engines: [] });
        expect(config.audio.dir).toBe(join(tempDir, 'audio'));
        expect(config.audio.externalOrigins).toEqual([]);
      });

      it('drops unusable engine entries and does not leak server-only keys', () => {
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
          features: { audio: true },
          audio: { dir: 'media/audio', tts: { engines: [{ id: 'piper', voices: [voice, { id: 'bad' }] }] } },
        }));
        const config = new SiteConfig(tempDir);
        const client = config.getClientConfig().audio as { engines: { voices: unknown[] }[] };
        expect(client.engines[0].voices).toHaveLength(1);
        expect(client).not.toHaveProperty('dir');
        expect(config.audio.dir).toBe(join(tempDir, 'media/audio'));
      });

      it('reports remote origins for the CSP only when audio is on', () => {
        const raw = { audio: { base: 'https://audio.example.com/x' } };
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify(raw));
        expect(new SiteConfig(tempDir).audio.externalOrigins).toEqual([]);
        writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ ...raw, features: { audio: true } }));
        expect(new SiteConfig(tempDir).audio.externalOrigins).toEqual(['https://audio.example.com']);
      });
    });

    it('includes commentary popularity when configured', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        commentaryPopularity: { MHC: 0 },
      }));
      const config = new SiteConfig(tempDir);
      const client = config.getClientConfig();
      expect(client.commentaryPopularity).toEqual({ MHC: 0 });
    });

    it('omits staleDays when default', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        offline: { staleDays: 15 },
      }));
      const config = new SiteConfig(tempDir);
      const client = config.getClientConfig();
      expect(client).not.toHaveProperty('staleDays');
    });

    it('includes staleDays when non-default', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        offline: { staleDays: 30 },
      }));
      const config = new SiteConfig(tempDir);
      const client = config.getClientConfig();
      expect(client.staleDays).toBe(30);
    });

    it('includes UI config when present', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        ui: { visibleThemes: ['light', 'dark'] },
      }));
      const config = new SiteConfig(tempDir);
      const client = config.getClientConfig();
      expect(client.ui).toEqual({ visibleThemes: ['light', 'dark'] });
    });
  });

  // ── persistAuth ─────────────────────────────────────────────────

  describe('persistAuth', () => {
    it('writes hash to site-config.json and removes password', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        auth: { password: 'plain' },
        repoUrl: 'keep-this',
      }));
      const config = new SiteConfig(tempDir);
      config.persistAuth('new:hash');

      const saved = JSON.parse(readFileSync(join(tempDir, 'site-config.json'), 'utf-8'));
      expect(saved.auth.passwordHash).toBe('new:hash');
      expect(saved.auth.password).toBeUndefined();
      expect(saved.repoUrl).toBe('keep-this');
    });

    it('writes hash to legacy server-config.json', () => {
      writeFileSync(join(tempDir, 'server-config.json'), JSON.stringify({
        sitePassword: 'plain',
        showTagGraph: true,
      }));
      const config = new SiteConfig(tempDir);
      config.persistAuth('legacy:newhash');

      const saved = JSON.parse(readFileSync(join(tempDir, 'server-config.json'), 'utf-8'));
      expect(saved.sitePasswordHash).toBe('legacy:newhash');
      expect(saved.sitePassword).toBeUndefined();
      expect(saved.showTagGraph).toBe(true);
    });
  });

  // ── getSearchPipelineConfig ─────────────────────────────────────

  describe('getSearchPipelineConfig', () => {
    it('loads pipeline config from referenced path', () => {
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({
        search: { mode: 'server', pipelineConfigPath: 'search-pipeline.json' },
      }));
      writeFileSync(join(tempDir, 'search-pipeline.json'), JSON.stringify({
        embedder: { provider: 'local-onnx' },
        hybrid: true,
      }));
      const config = new SiteConfig(tempDir);
      const pipeline = config.getSearchPipelineConfig();
      expect(pipeline).not.toBeNull();
      expect(pipeline!.embedder.provider).toBe('local-onnx');
    });

    it('returns null when pipeline config missing', () => {
      writeFileSync(join(tempDir, 'site-config.json'), '{}');
      const config = new SiteConfig(tempDir);
      const pipeline = config.getSearchPipelineConfig();
      expect(pipeline).toBeNull();
    });
  });

  // ── Invalid/corrupt files ───────────────────────────────────────

  describe('error handling', () => {
    it('handles malformed site-config.json gracefully', () => {
      writeFileSync(join(tempDir, 'site-config.json'), '{invalid json');
      const config = new SiteConfig(tempDir);
      // Should fall back to defaults rather than crash
      expect(config.auth.enabled).toBe(true);
      expect(config.modules).toBeNull();
    });

    it('handles malformed server-config.json gracefully', () => {
      writeFileSync(join(tempDir, 'server-config.json'), '{bad json');
      const config = new SiteConfig(tempDir);
      expect(config.auth.enabled).toBe(true);
    });
  });

  // ── search.mode: remote ─────────────────────────────────────────

  describe('search.mode remote', () => {
    const write = (search: object) =>
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ search }));

    it('defaults via to server and strips trailing slashes', () => {
      write({ mode: 'remote', remote: { url: 'https://search.example.org/' } });
      const c = new SiteConfig(tempDir);
      expect(c.search.mode).toBe('remote');
      expect(c.searchRemote).toEqual({ url: 'https://search.example.org', via: 'server', apiKey: undefined });
      expect(c.remoteSearchBrowserOrigin).toBeNull();
      expect(c.getSearchPipelineConfig()).toBeNull();
    });

    it('via server keeps the url and key off the client', () => {
      write({ mode: 'remote', remote: { url: 'http://localhost:8080', via: 'server', apiKey: 'SECRET' } });
      const cfg = new SiteConfig(tempDir).getClientConfig();
      expect(cfg.search).toEqual({ semantic: 'remote', remote: { via: 'server', noticeVersion: 1 } });
      expect(JSON.stringify(cfg)).not.toContain('SECRET');
      expect(JSON.stringify(cfg)).not.toContain('localhost');
    });

    it('via browser sends url and key, and exposes the CSP origin', () => {
      write({ mode: 'remote', remote: { url: 'https://search.example.org/api/', via: 'browser', apiKey: 'K' } });
      const c = new SiteConfig(tempDir);
      expect(c.getClientConfig().search).toEqual({
        semantic: 'remote',
        remote: { via: 'browser', noticeVersion: 1, url: 'https://search.example.org/api', apiKey: 'K' },
      });
      expect(c.remoteSearchBrowserOrigin).toBe('https://search.example.org');
    });

    it('omits apiKey for via browser when none is set', () => {
      write({ mode: 'remote', remote: { url: 'https://search.example.org', via: 'browser' } });
      const remote = (new SiteConfig(tempDir).getClientConfig().search as any).remote;
      expect(remote).not.toHaveProperty('apiKey');
    });

    it.each([
      ['missing remote', undefined],
      ['empty url', { url: '' }],
      ['not a url', { url: 'not a url' }],
      ['non-http scheme', { url: 'ftp://search.example.org' }],
    ])('degrades to off with %s', (_name, remote) => {
      write({ mode: 'remote', ...(remote ? { remote } : {}) });
      const c = new SiteConfig(tempDir);
      expect(c.searchRemote).toBeNull();
      expect(c.search.mode).toBe('off');
      expect(c.remoteSearchBrowserOrigin).toBeNull();
      expect(c.getClientConfig().search).toEqual({ semantic: 'off' });
      expect(c.getSearchPipelineConfig()).toBeNull();
    });

    it('treats an unknown via as server', () => {
      write({ mode: 'remote', remote: { url: 'https://s.example', via: 'carrier-pigeon' } });
      expect(new SiteConfig(tempDir).searchRemote?.via).toBe('server');
    });

    it('ignores the remote block in other modes', () => {
      write({ mode: 'browser', remote: { url: 'https://s.example', via: 'browser' } });
      const c = new SiteConfig(tempDir);
      expect(c.searchRemote).toBeNull();
      expect(c.remoteSearchBrowserOrigin).toBeNull();
      expect(c.getClientConfig().search).toEqual({ semantic: 'browser' });
    });
  });

  describe('featureModules', () => {
    it('switches every optional module off when site-config.json is malformed', () => {
      writeFileSync(join(tempDir, 'site-config.json'), '{ "featureModules": { "games": false }, }');
      const modules = new SiteConfig(tempDir).featureModules;
      expect(modules).toMatchObject({ games: false, present: false, 'word-study': false });
      expect(Object.values(modules).every((on) => on === false)).toBe(true);
    });

    const write = (featureModules: unknown) =>
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ featureModules }));

    it('is empty when absent', () => {
      writeFileSync(join(tempDir, 'site-config.json'), '{}');
      expect(new SiteConfig(tempDir).featureModules).toEqual({});
    });

    it('parses booleans and ignores other values and unknown ids are kept', () => {
      write({ 'word-study': false, games: true, present: 'no', quiz: 0, 'not-a-module': false });
      expect(new SiteConfig(tempDir).featureModules).toEqual({ 'word-study': false, games: true, 'not-a-module': false });
    });

    it('ignores a non-object value', () => {
      write(['games']);
      expect(new SiteConfig(tempDir).featureModules).toEqual({});
    });
  });

  describe('banners', () => {
    const write = (banners: unknown) =>
      writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify({ banners }));

    it('is empty and absent from the client config by default', () => {
      writeFileSync(join(tempDir, 'site-config.json'), '{}');
      const c = new SiteConfig(tempDir);
      expect(c.banners).toEqual([]);
      expect(c.getClientConfig().banners).toBeUndefined();
    });

    it('keeps valid banners, skips bad entries, drops unsafe colors and links', () => {
      write([
        { id: 'beta', message: { en: 'Beta', es: 'Beta ES' }, color: '#b45309', dismissible: true, link: { url: 'https://x.test/f', label: 'Feedback' } },
        { message: 'no id' },
        { id: 'empty', message: '  ' },
        { id: 'evil', message: '<b>hi</b>', color: 'red; background:url(x)', link: { url: 'javascript:alert(1)', label: 'x' } },
        'junk',
      ]);
      const c = new SiteConfig(tempDir);
      expect(c.banners).toEqual([
        { id: 'beta', message: { en: 'Beta', es: 'Beta ES' }, color: '#b45309', dismissible: true, link: { url: 'https://x.test/f', label: 'Feedback' } },
        { id: 'evil', message: '<b>hi</b>', dismissible: false },
      ]);
      expect(c.getClientConfig().banners).toHaveLength(2);
    });

    it('ignores a non-array value', () => {
      write({ id: 'x', message: 'y' });
      expect(new SiteConfig(tempDir).banners).toEqual([]);
    });
  });
  // ── usageStats (task 0236) ──────────────────────────────────────

  describe('usageStats', () => {
    const write = (c: object) => writeFileSync(join(tempDir, 'site-config.json'), JSON.stringify(c));

    it('is off by default with safe defaults and no dashboard access', () => {
      write({});
      const c = new SiteConfig(tempDir);
      expect(c.isEnabled('usageStats')).toBe(false);
      const { config, warnings } = c.usageStats;
      expect(warnings).toEqual([]);
      expect(config.operatorToken).toBe('');
      expect(config.allowIps).toEqual([]);
      expect(config.k).toBe(10);
      expect(config.flushSeconds).toBe(60);
      expect(config.dbFile).toBe(join(tempDir, 'usage-stats', 'stats.db'));
    });

    it('turns on with features.usageStats and keeps the db under the app state dir when given', () => {
      write({ features: { usageStats: true }, usageStats: { k: 20 } });
      const state = join(tempDir, 'state');
      const c = new SiteConfig(tempDir, state);
      expect(c.isEnabled('usageStats')).toBe(true);
      expect(c.usageStats.config.k).toBe(20);
      expect(c.usageStats.config.dbFile).toBe(join(state, 'usage-stats', 'stats.db'));
      expect(c.usageStats.config.geoipFile).toBe(join(tempDir, 'geoip', 'dbip-city-lite.mmdb'));
    });

    it('never puts the token or allow-list in the client config', () => {
      write({ features: { usageStats: true }, usageStats: { operatorToken: 'operator-token-0123456789abcdef', allowIps: ['203.0.113.5'] } });
      const c = new SiteConfig(tempDir);
      expect(c.usageStats.config.operatorToken).toBe('operator-token-0123456789abcdef');
      const json = JSON.stringify(c.getClientConfig());
      expect(json).not.toContain('operator-token-0123456789abcdef');
      expect(json).not.toContain('203.0.113.5');
      expect(json).not.toContain('operatorToken');
      expect(json).not.toContain('allowIps');
      expect((c.getClientConfig() as { features: Record<string, boolean> }).features.usageStats).toBe(true);
    });

    it('accepts usage-stats as a known module id', async () => {
      const { KNOWN_FEATURE_MODULE_IDS } = await import('../SiteConfig');
      expect(KNOWN_FEATURE_MODULE_IDS).toContain('usage-stats');
    });
  });
});
