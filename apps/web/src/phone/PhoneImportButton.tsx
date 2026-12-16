/** "Import a module file" for the Android app: system file picker (SAF) -> OPFS. Phone build only; English text until the app's strings are translated. */
import { useState } from 'preact/hooks';
import { importModuleFromUrl, ImportError } from './importModule';

interface FilesPlugin {
  pick(): Promise<{ id: string; url: string; name: string; size: number }>;
  release(o: { id: string }): Promise<void>;
}

function filesPlugin(): FilesPlugin | null {
  const c = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean; registerPlugin?: <T>(n: string) => T } }).Capacitor;
  return c?.isNativePlatform?.() && c.registerPlugin ? c.registerPlugin<FilesPlugin>('Files') : null;
}

export function PhoneImportButton() {
  const [status, setStatus] = useState<string>('');
  const files = filesPlugin();
  if (!files) return null;
  const run = async () => {
    setStatus('');
    let picked: Awaited<ReturnType<FilesPlugin['pick']>> | undefined;
    try {
      picked = await files.pick();
      setStatus(`Importing ${picked.name}...`);
      const r = await importModuleFromUrl(picked.url, picked.name);
      setStatus(`Imported ${r.abbr} (${Math.round(r.bytes / 1024 / 1024)} MB). Restart the app to use it.`);
    } catch (e) {
      const cancelled = (e as { code?: string }).code === 'cancelled' || (e as Error).message === 'cancelled';
      setStatus(cancelled ? '' : e instanceof ImportError ? e.message : `Import failed: ${(e as Error).message}`);
    } finally {
      if (picked) void files.release({ id: picked.id });
    }
  };
  return (
    <div class="settings-panel__field">
      <button type="button" class="settings-panel__button" onClick={run}>Import a module file</button>
      {status && <div role="status">{status}</div>}
    </div>
  );
}
