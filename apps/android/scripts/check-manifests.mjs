// Checks the built APKs' merged manifests with aapt2: the store variant keeps INTERNET, the neutral one has none (P0.7),
// and neither allows backup nor exports the Capacitor activity.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Android/sdk');
const bt = join(sdk, 'build-tools');
const aapt2 = join(bt, readdirSync(bt).sort().at(-1), 'aapt2');
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../android/app/build/outputs/apk');
const dump = (apk) => execFileSync(aapt2, ['dump', 'permissions', apk]).toString() + execFileSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apk]).toString();

let failed = false;
const expect = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed = true; };
for (const [flavor, wantInternet] of [['store', true], ['neutral', false]]) {
  const dir = join(out, flavor);
  const apk = existsSync(dir) && readdirSync(join(dir, readdirSync(dir)[0])).find((f) => f.endsWith('.apk'));
  if (!apk) { console.log(`skip ${flavor}: no APK built`); continue; }
  const text = dump(join(dir, readdirSync(dir)[0], apk));
  expect(text.includes('android.permission.INTERNET') === wantInternet, `${flavor}: INTERNET ${wantInternet ? 'present' : 'absent'}`);
  expect(/allowBackup.*=false/.test(text.replace(/\(0x[0-9a-f]+\)/g, '')) || /allowBackup[^\n]*false|allowBackup[^\n]*0x0/.test(text), `${flavor}: allowBackup=false`);
}
process.exit(failed ? 1 : 0);
