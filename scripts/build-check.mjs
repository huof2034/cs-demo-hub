import { build } from 'vite'
import { builtinModules } from 'node:module'
await build({configFile:false,build:{outDir:'.test-data/runtime',ssr:true,lib:{entry:'scripts/download-check.ts',formats:['cjs'],fileName:()=> 'download-check.cjs'},rollupOptions:{external:['electron','7zip-bin','playwright-core','cheerio',...builtinModules,...builtinModules.map(x=>'node:'+x)]}}})
