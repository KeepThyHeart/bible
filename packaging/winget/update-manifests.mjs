#!/usr/bin/env node
// Writes a winget manifest set for one release from the templates in ./templates.
//
//   node packaging/winget/update-manifests.mjs                       # version from apps/desktop/package.json, downloads the release .exe
//   node packaging/winget/update-manifests.mjs --version 1.0.1
//   node packaging/winget/update-manifests.mjs --installer ./Setup.exe   # hash a local file instead of downloading
//   node packaging/winget/update-manifests.mjs --tag v1.0.1 --dry-run    # print, write nothing
//
// Options:
//   --version <x.y.z>       default: apps/desktop/package.json "version"
//   --tag <tag>             release tag, default v<version>
//   --installer <path>      local NSIS installer; its hash is used, the URL still points at the release
//   --url <url>             override the InstallerUrl
//   --release-date <date>   YYYY-MM-DD; default: the GitHub release's publish date, else today
//   --id <PackageIdentifier>  default KeepThyHeart.BibleDesktop
//   --out <dir>             manifests root, default packaging/winget/manifests
//   --dry-run               print the manifests, write nothing
//   --keep-download <dir>   cache the downloaded installer here (default: temp dir, deleted)
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, statSync, rmSync, createWriteStream, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { get as httpsGet } from 'node:https'
import { pipeline } from 'node:stream/promises'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')

const die = (msg) => {
  console.error(`error: ${msg}`)
  process.exit(1)
}

function parseArgs(argv) {
  const opts = {}
  const valued = ['version', 'tag', 'installer', 'url', 'release-date', 'id', 'out', 'keep-download']
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') continue // `pnpm run winget:manifests -- --version x` passes the separator through
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--help' || a === '-h') {
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'))
      process.exit(0)
    } else if (a.startsWith('--') && valued.includes(a.slice(2).split('=')[0])) {
      const [k, inline] = a.slice(2).split(/=(.*)/s)
      const v = inline ?? argv[++i]
      if (v == null || v.startsWith('--')) die(`--${k} needs a value`)
      opts[k] = v
    } else die(`unknown argument: ${a} (try --help)`)
  }
  return opts
}

const opts = parseArgs(process.argv.slice(2))
const branding = JSON.parse(readFileSync(join(repo, 'admin/brand/branding.json'), 'utf8'))
const pkgVersion = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version

const version = opts.version ?? (opts.tag ? opts.tag.replace(/^v/, '') : pkgVersion)
// winget accepts more, but our releases are plain semver, optionally with a prerelease tag.
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) die(`invalid version "${version}" (expected x.y.z)`)
const tag = opts.tag ?? `v${version}`
const packageId = opts.id ?? 'KeepThyHeart.BibleDesktop'
if (!/^[^.\s\\/:*?"<>|]+(\.[^.\s\\/:*?"<>|]+){1,7}$/.test(packageId)) die(`invalid PackageIdentifier "${packageId}"`)
if (opts['release-date'] && !/^\d{4}-\d{2}-\d{2}$/.test(opts['release-date'])) die('--release-date must be YYYY-MM-DD')

const { productName, githubOrg, githubRepo, siteUrl, license, copyrightHolder } = branding
for (const [k, v] of Object.entries({ productName, githubOrg, githubRepo, siteUrl, license, copyrightHolder })) {
  if (!v) die(`admin/brand/branding.json is missing "${k}"`)
}

// electron-builder NSIS default artifact name is "${productName} Setup ${version}.exe";
// GitHub rewrites the spaces to hyphens in the asset name (verified on v1.0.0).
const assetName = `${productName.replace(/\s+/g, '-')}-Setup-${version}.exe`
const installerUrl = opts.url ?? `https://github.com/${githubOrg}/${githubRepo}/releases/download/${tag}/${assetName}`

// Uninstall registry key: electron-builder uses the (pinned) NSIS guid verbatim, no braces.
const PRODUCT_CODE = 'd159dead-52c2-56b9-8a81-6c170917f41d'

// node:https rather than fetch(): undici's connect path times out on some VMs where https works.
function request(url, headers = {}, redirects = 5) {
  return new Promise((resolveReq, reject) => {
    httpsGet(url, { headers: { 'User-Agent': 'bible-winget-manifests', ...headers } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume()
        if (redirects <= 0) return reject(new Error('too many redirects'))
        return resolveReq(request(new URL(res.headers.location, url).href, headers, redirects - 1))
      }
      resolveReq(res)
    }).on('error', reject)
  })
}

async function sha256File(path) {
  const h = createHash('sha256')
  await pipeline(createReadStream(path), h)
  return h.digest('hex').toUpperCase()
}

async function obtainInstaller() {
  if (opts.installer) {
    const p = resolve(opts.installer)
    if (!existsSync(p) || !statSync(p).isFile()) die(`installer not found: ${p}`)
    return { path: p, cleanup: () => {} }
  }
  const dir = opts['keep-download'] ? resolve(opts['keep-download']) : mkdtempSync(join(tmpdir(), 'winget-'))
  mkdirSync(dir, { recursive: true })
  const dest = join(dir, assetName)
  if (opts['keep-download'] && existsSync(dest)) {
    console.error(`using cached ${dest}`)
    return { path: dest, cleanup: () => {} }
  }
  console.error(`downloading ${installerUrl}`)
  let res
  try {
    res = await request(installerUrl)
  } catch (e) {
    die(`download failed: ${e.message}`)
  }
  if (res.statusCode !== 200) die(`download failed: HTTP ${res.statusCode} for ${installerUrl} (is the release published and the asset name right?)`)
  await pipeline(res, createWriteStream(dest))
  return { path: dest, cleanup: () => { if (!opts['keep-download']) rmSync(dir, { recursive: true, force: true }) } }
}

async function releaseDate() {
  if (opts['release-date']) return opts['release-date']
  try {
    const r = await request(`https://api.github.com/repos/${githubOrg}/${githubRepo}/releases/tags/${tag}`, { Accept: 'application/vnd.github+json' })
    let body = ''
    for await (const chunk of r) body += chunk
    if (r.statusCode === 200) {
      const j = JSON.parse(body)
      if (j.published_at) return j.published_at.slice(0, 10)
    }
  } catch { /* offline: fall through */ }
  return new Date().toISOString().slice(0, 10)
}

const inst = await obtainInstaller()
const sha256 = await sha256File(inst.path)
inst.cleanup()
const date = await releaseDate()

const vars = {
  PACKAGE_ID: packageId,
  VERSION: version,
  SHA256: sha256,
  INSTALLER_URL: installerUrl,
  PRODUCT_CODE,
  RELEASE_DATE: date,
  PRODUCT_NAME: productName,
  GITHUB_ORG: githubOrg,
  GITHUB_REPO: githubRepo,
  SITE_URL: siteUrl,
  LICENSE: license,
  COPYRIGHT_HOLDER: copyrightHolder.replace(/\s*<[^>]*>/, ''),
}
const render = (name) =>
  readFileSync(join(here, 'templates', `${name}.tpl`), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in vars)) die(`template ${name} uses unknown placeholder {{${k}}}`)
    return vars[k]
  })

const files = {
  [`${packageId}.yaml`]: render('version.yaml'),
  [`${packageId}.installer.yaml`]: render('installer.yaml'),
  [`${packageId}.locale.en-US.yaml`]: render('locale.en-US.yaml'),
}

// Mirror winget-pkgs: manifests/<first letter lowercase>/<Id parts...>/<version>/
const root = resolve(opts.out ?? join(here, 'manifests'))
const dir = join(root, packageId[0].toLowerCase(), ...packageId.split('.'), version)

if (opts.dryRun) {
  console.log(`# dry run: would write to ${dir}`)
  for (const [n, c] of Object.entries(files)) console.log(`\n# ---- ${n} ----\n${c}`)
} else {
  mkdirSync(dir, { recursive: true })
  for (const [n, c] of Object.entries(files)) writeFileSync(join(dir, n), c)
  console.log(`Wrote ${Object.keys(files).length} manifests to ${dir}\nInstallerSha256: ${sha256}`)
}
