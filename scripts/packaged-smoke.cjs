const { _electron: electron }=require('playwright-core')
const fs=require('node:fs/promises');const path=require('node:path');const { DatabaseSync }=require('node:sqlite');const assert=require('node:assert/strict');const {execFileSync}=require('node:child_process')
const data=path.resolve('.test-data/packaged-smoke')
;(async()=>{
  const formats=execFileSync(path.resolve('release/win-unpacked/resources/7zip/7z.exe'),['i'],{windowsHide:true,encoding:'utf8'});assert.match(formats,/Rar5/);console.log('PACKAGED_CODEC_PASS: RAR and RAR5 codecs present')
  await fs.mkdir(data,{recursive:true})
  const db=new DatabaseSync(path.join(data,'hub.sqlite'));db.exec('CREATE TABLE IF NOT EXISTS documents(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id))')
  const settings={libraryDir:path.resolve('.test-data/library-chosen'),steamPath:'',gamePath:'',browserPath:'',followedTeams:[{id:9565,name:'Vitality'}]}
  db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?)').run('settings','main',JSON.stringify(settings));db.close()
  for(let run=0;run<2;run++){
    const app=await electron.launch({executablePath:path.resolve('release/win-unpacked/CS Demo Hub.exe'),args:[],env:{...process.env,CS_DEMO_TEST_DATA:data,CS_DEMO_NO_AUTO_REFRESH:'1',CS_DEMO_NO_AUTO_UPDATE:'1'}})
    try{
      const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('.hero')
      const state=await page.evaluate(()=>window.hub.state());assert.equal(state.settings.followedTeams[0].id,9565);assert.equal(state.settings.libraryDir,settings.libraryDir);assert.ok(state.settings.browserPath.toLowerCase().endsWith('chrome.exe'));assert.ok(state.settings.gamePath)
      if(run===0){
        const oldDate=Date.now()-40*86400000;const recentDate=Date.now()-3600000
        const event={id:88,name:'TEST FIXTURE / Long CS2 Event',start:oldDate,end:recentDate,status:'past'}
        const match=(id,date)=>({id,date,url:`https://www.hltv.org/matches/${id}/fixture`,team1:{id:9565,name:'Vitality'},team2:{id:7020,name:'Spirit'},score1:2,score2:1,format:'bo3',stars:2,event:{id:88,name:event.name},followedTeamIds:[9565],demoStatus:'available',maps:[{name:'Nuke',score1:13,score2:9,played:true}],demos:[{name:'Test fixture',url:'https://www.hltv.org/download/demo/0'}],detailAt:Date.now()})
        const matches=[match(100,recentDate),match(101,oldDate)]
        await app.evaluate(({ipcMain},{event,matches})=>{
          ipcMain.removeHandler('hub:events');ipcMain.handle('hub:events',()=>({events:[event],hasMore:false}));ipcMain.removeHandler('hub:event');ipcMain.handle('hub:event',()=>({event,matches,refresh:{complete:true,at:Date.now()}}));ipcMain.removeHandler('hub:detail');ipcMain.handle('hub:detail',(_e,id)=>matches.find(m=>m.id===id))
        },{event,matches})
        await page.getByRole('button',{name:'赛事',exact:true}).click();await page.locator('.event-card').waitFor();await page.locator('.event-card').click();await page.getByRole('heading',{name:'赛事全部比赛',exact:true}).waitFor();assert.equal(await page.locator('.match-card').count(),2)
        await page.getByRole('button',{name:'支持队伍',exact:true}).click();assert.equal(await page.locator('.match-card').count(),2)
        await page.locator('.match-card').first().click();await page.getByRole('heading',{name:'地图与比分',exact:true}).waitFor();assert.equal(await page.locator('.map-result').count(),1);await page.keyboard.press('Escape')
        await page.screenshot({path:path.resolve('.test-data/event-layout.png')})
      }
      assert.deepEqual(errors,[])
      console.log(`PACKAGED_SMOKE_PASS run=${run+1}: startup, Chrome/Steam/CS2 detection, persisted settings${run===0?', event navigation, full-history layout and match details':''}`)
    }finally{await app.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1})
