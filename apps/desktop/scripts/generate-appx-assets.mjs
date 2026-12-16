#!/usr/bin/env node
// Renders the Microsoft Store / MSIX tile assets that electron-builder's `appx`
// target picks up from <buildResources>/appx/ (apps/desktop/resources/appx/).
// Source of truth: admin/brand/icon.svg (falls back to resources/icon.svg).
// Renderer: @resvg/resvg-js (already a dependency of apps/desktop), no installs.
//
// Usage: node scripts/generate-appx-assets.mjs [--out <dir>]
// File names are the ones AppxTarget.js reads; anything missing falls back to
// electron-builder's sample art, so keep all of them.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const here = dirname(fileURLToPath(import.meta.url))
const desktop = resolve(here, '..')
const repo = resolve(desktop, '../..')

const argv = process.argv.slice(2)
let outDir = join(desktop, 'resources', 'appx')
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out' && argv[i + 1]) outDir = resolve(argv[++i])
  else {
    console.error(`Unknown or incomplete argument: ${argv[i]}\nUsage: node scripts/generate-appx-assets.mjs [--out <dir>]`)
    process.exit(2)
  }
}

const sourceCandidates = [join(repo, 'admin/brand/icon.svg'), join(desktop, 'resources/icon.svg')]
const source = sourceCandidates.find(existsSync)
if (!source) {
  console.error(`No icon found. Looked for:\n  ${sourceCandidates.join('\n  ')}`)
  process.exit(1)
}
const iconSvg = readFileSync(source, 'utf8')
const iconUri = `data:image/svg+xml;base64,${Buffer.from(iconSvg).toString('base64')}`
const BRAND = '#2563eb' // branding.json themeColor

/** Icon fills the canvas (square tiles). */
const square = (n) => ({ width: n, height: n, svg: iconSvg })

/** Icon centred on a brand-coloured wide canvas, with Store-safe padding. */
const wide = (w, h) => {
  const size = Math.round(h * 0.8)
  const x = Math.round((w - size) / 2)
  const y = Math.round((h - size) / 2)
  return {
    width: w,
    height: h,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${BRAND}"/>
  <image x="${x}" y="${y}" width="${size}" height="${size}" href="${iconUri}"/>
</svg>`,
  }
}

const assets = {
  'StoreLogo.png': square(50),
  'Square44x44Logo.png': square(44),
  'Square150x150Logo.png': square(150),
  'Wide310x150Logo.png': wide(310, 150),
  'SmallTile.png': square(71),
  'LargeTile.png': square(310),
}

mkdirSync(outDir, { recursive: true })
for (const [name, { width, height, svg }] of Object.entries(assets)) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: 'rgba(0,0,0,0)' }).render()
  if (png.width !== width || png.height !== height) {
    console.error(`${name}: rendered ${png.width}x${png.height}, expected ${width}x${height}`)
    process.exit(1)
  }
  writeFileSync(join(outDir, name), png.asPng())
  console.log(`${name}  ${width}x${height}`)
}
console.log(`Wrote ${Object.keys(assets).length} assets to ${outDir} from ${source}`)
