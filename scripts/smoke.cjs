const { _electron: electron } = require('playwright-core')
const path=require('node:path');const fs=require('node:fs/promises')
;(async()=>{
  const data=path.resolve('.test-data/smoke');await fs.mkdir(data,{recursive:true})
  const app=await electron.launch({args:['.'],env:{...process.env,CS_DEMO_TEST_DATA:data,CS_DEMO_NO_AUTO_REFRESH:'1',CS_DEMO_NO_AUTO_UPDATE:'1'},timeout:30000})
  try{
    const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('.hero')
    const state=await page.evaluate(()=>window.hub.state());console.log(JSON.stringify({version:state.version,steam:!!state.settings.steamPath,game:!!state.settings.gamePath,browser:!!state.settings.browserPath}))
    await page.screenshot({path:path.resolve('.test-data/home.png')})
    await page.getByRole('button',{name:'本地 Demo 库',exact:true}).click();await page.getByRole('heading',{name:'本地 Demo 库',exact:true}).waitFor()
    await page.screenshot({path:path.resolve('.test-data/library.png')})
    await page.getByRole('button',{name:/^设置/}).click();await page.getByRole('heading',{name:'设置',exact:true}).waitFor();await page.screenshot({path:path.resolve('.test-data/settings.png')})
    await page.getByRole('button',{name:'管理队伍',exact:true}).click();await page.getByText('你支持谁？',{exact:true}).waitFor();await page.screenshot({path:path.resolve('.test-data/teams.png')});await page.keyboard.press('Escape')
    if(errors.length)throw Error(errors.join('\n'));console.log('UI_SMOKE_PASS')
  }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
