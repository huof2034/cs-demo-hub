import { build } from 'vite'
import { builtinModules } from 'node:module'

const name = process.argv[2] || 'download-check'
await build({
  configFile: false,
  build: {
    outDir: '.test-data/runtime',
    ssr: true,
    lib: { entry: `scripts/${name}.ts`, formats: ['cjs'], fileName: () => `${name}.js` },
    rollupOptions: { external: ['electron', '7zip-bin', 'playwright-core', 'cheerio', ...builtinModules, ...builtinModules.map(x => 'node:' + x)] }
  }
})
