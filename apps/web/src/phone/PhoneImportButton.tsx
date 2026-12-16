/** "Import a module file" for the Android app: system file picker (SAF) -> OPFS. Phone build only. Takes a module (.db/.db.gz, "not verified") or a signed .biblepack. */
import { useState } from 'preact/hooks';
import i18n from '../i18n';
import { importModuleFromUrl, ImportError } from './importModule';
import { importPackFromBlob, PackImportError } from './importPack';

interface FilesPlugin {
  pick(): Promise<{ id: string; url: string; name: string; size: number }>;
  release(o: { id: string }): Promise<void>;
}

function filesPlugin(): FilesPlugin | null {
  const c = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean; registerPlugin?: <T>(n: string) => T } }).Capacitor;
  return c?.isNativePlatform?.() && c.registerPlugin ? c.registerPlugin<FilesPlugin>('Files') : null;
}

/** English fallback when a key has no translation yet (see r3/requests-K2.md for the keys). */
const tr = (key: string, fallback: string, opts?: Record<string, unknown>): string => i18n.t(key, { defaultValue: fallback, ...opts }) as string;

interface Pending { message: string; resolve: (ok: boolean) => void }

export function PhoneImportButton() {
  const [status, setStatus] = useState<string>('');
  const [pending, setPending] = useState<Pending | null>(null);
  const files = filesPlugin();
  if (!files) return null;
  const confirmUnverified = (info: { message: string }) =>
    new Promise<boolean>((resolve) => setPending({ message: info.message, resolve }));
  const answer = (ok: boolean) => { pending?.resolve(ok); setPending(null); };
  const run = async () => {
    setStatus('');
    let picked: Awaited<ReturnType<FilesPlugin['pick']>> | undefined;
    try {
      picked = await files.pick();
      setStatus(tr('phoneImport.importing', 'Importing {{name}}...', { name: picked.name }));
      if (/\.biblepack$/i.test(picked.name)) {
        const res = await fetch(picked.url);
        if (!res.ok) throw new ImportError('read', `cannot read the file (HTTP ${res.status})`);
        const r = await importPackFromBlob(await res.blob(), { confirmUnverified });
        setStatus(tr(r.status === 'verified' ? 'phoneImport.packVerified' : 'phoneImport.packInstalled',
          r.status === 'verified' ? 'Installed {{name}} (verified): {{modules}}.' : 'Installed {{name}} (not verified): {{modules}}.',
          { name: r.name, modules: r.modules.join(', ') }));
      } else {
        const r = await importModuleFromUrl(picked.url, picked.name);
        setStatus(tr('phoneImport.moduleImported', 'Imported {{abbr}} ({{mb}} MB, not verified). It is ready to use.', { abbr: r.abbr, mb: Math.round(r.bytes / 1024 / 1024) }));
      }
    } catch (e) {
      const cancelled = (e as { code?: string }).code === 'cancelled' || (e as Error).message === 'cancelled';
      if (cancelled) setStatus('');
      else if (e instanceof PackImportError && e.code === 'declined') setStatus(tr('phoneImport.declined', 'Installation cancelled.'));
      else if (e instanceof PackImportError || e instanceof ImportError) setStatus(e.message);
      else setStatus(tr('phoneImport.failed', 'Import failed: {{message}}', { message: (e as Error).message }));
    } finally {
      if (picked) void files.release({ id: picked.id });
    }
  };
  return (
    <div class="settings-panel__field">
      <button type="button" class="settings-panel__button" onClick={run}>{tr('phoneImport.button', 'Import a module file')}</button>
      {pending && (
        <div role="alertdialog" aria-label={tr('phoneImport.unverifiedTitle', 'Pack not verified')}>
          <div>{pending.message} {tr('phoneImport.unverifiedHint', 'Install it only if you trust where it came from.')}</div>
          <button type="button" class="settings-panel__button" onClick={() => answer(true)}>{tr('phoneImport.installAnyway', 'Install anyway')}</button>
          <button type="button" class="settings-panel__button" onClick={() => answer(false)}>{tr('phoneImport.cancel', 'Cancel')}</button>
        </div>
      )}
      {status && <div role="status">{status}</div>}
    </div>
  );
}
