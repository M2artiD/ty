import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { uiSignature } from './server/ui-build.mjs'
import packageInfo from './package.json' with { type: 'json' }
const entry = (file) => fileURLToPath(new URL(file, import.meta.url))
export default defineConfig({
  plugins: [{
    name: 'ty-ui-build',
    apply: 'build',
    transformIndexHtml() {
      const content = packageInfo.version + '@' + uiSignature(entry('./'))
      return [{tag:'meta',attrs:{name:'ty-build',content},injectTo:'head'}]
    },
  }],
  build: { rollupOptions: { input: { workbench: entry('./index.html'), gui: entry('./gui.html') } } },
})
