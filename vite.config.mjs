import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { uiAssetManifest, uiSignature } from './server/ui-build.mjs'
import packageInfo from './package.json' with { type: 'json' }
const entry = (file) => fileURLToPath(new URL(file, import.meta.url))
export default defineConfig({
  plugins: [{
    name: 'ty-ui-build',
    apply: 'build',
    // Vite may inline or drop chunks while transforming HTML. Stamp only
    // final emitted assets, never stale files kept for an older open tab.
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const assets = Object.values(bundle).filter(file => file.fileName.startsWith('assets/'))
        const manifest = uiAssetManifest(assets.map(file =>
          [file.fileName.slice('assets/'.length), file.type === 'chunk' ? file.code : file.source]))
        const content = packageInfo.version + '@' + uiSignature(entry('./'))
        const stamp = '<meta name="ty-build" content="' + content + '" data-assets="' + manifest + '">'
        for (const entryName of ['gui.html', 'index.html']) {
          const page = bundle[entryName]
          if (!page || typeof page.source !== 'string' || !page.source.includes('</head>'))
            throw Error('无法标记图形入口 ' + entryName)
          page.source = page.source.replace('</head>', '  ' + stamp + '\n</head>')
        }
      },
    },
  }],
  build: { rollupOptions: { input: { workbench: entry('./index.html'), gui: entry('./gui.html') } } },
})
