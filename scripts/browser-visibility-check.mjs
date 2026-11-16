import { build } from 'vite'
import { builtinModules } from 'node:module'
import { spawnSync } from 'node:child_process'
await build({ configFile: false, build: {
  outDir: '.test-data/browser-visibility-20261116/runtime', ssr: true,
  lib: { entry: 'scripts/browser-visibility-check.ts', formats: ['cjs'], fileName: () => 'check.cjs' },
  rollupOptions: { output: { entryFileNames: 'check.cjs', format: 'cjs' }, external: ['playwright-core', 'cheerio', ...builtinModules, ...builtinModules.map(name => 'node:' + name)] }
} })
const result = spawnSync(process.execPath, ['.test-data/browser-visibility-20261116/runtime/check.cjs', ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
