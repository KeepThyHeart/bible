// Runs Gradle in apps/android/android with a JDK 21 and the Android SDK found in the usual user-space places.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const home = homedir();
function findJdk() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin/java'))) return process.env.JAVA_HOME;
  const dir = join(home, '.local/jdk');
  if (existsSync(dir)) {
    const hit = readdirSync(dir).find((d) => existsSync(join(dir, d, 'bin/java')));
    if (hit) return join(dir, hit);
  }
  return undefined;
}
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(home, 'Android/sdk');
const jdk = findJdk();
if (!jdk || !existsSync(sdk)) {
  console.error(`Need a JDK 21 (JAVA_HOME or ~/.local/jdk/*) and the Android SDK (ANDROID_HOME or ~/Android/sdk). jdk=${jdk} sdk=${sdk}`);
  process.exit(2);
}
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../android');
const r = spawnSync('./gradlew', process.argv.slice(2), {
  cwd: dir,
  stdio: 'inherit',
  env: { ...process.env, JAVA_HOME: jdk, ANDROID_HOME: sdk, PATH: `${join(jdk, 'bin')}:${process.env.PATH}` },
});
process.exit(r.status ?? 1);
