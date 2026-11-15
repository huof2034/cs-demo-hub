const { spawn,execFileSync }=require('node:child_process');const { _electron:electron }=require('playwright-core');const { DatabaseSync }=require('node:sqlite');const path=require('node:path');const fs=require('node:fs/promises');const assert=require('node:assert/strict')
const root=path.resolve('.test-data/installer-check'),target=path.join(root,'installed'),data=path.join(root,'data'),installer=path.resolve(`release/CS-Demo-Hub-Setup-${require('../package.json').version}-x64.exe`)
const exec=(file,args)=>new Promise((res,rej)=>{const p=spawn(file,args,{windowsHide:true,windowsVerbatimArguments:true,stdio:'ignore'});p.on('error',rej);p.on('exit',c=>c===0?res():rej(Error('Installer exit '+c)))})
;(async()=>{
  try{const out=execFileSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall','/s','/f','CS Demo Hub','/d'],{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','ignore']});if(out.includes('DisplayName')&&out.includes('CS Demo Hub'))throw Error('已有 CS Demo Hub 安装，跳过安装测试以保护原安装')}catch(e){if(e.status!==1)throw e}
  await fs.mkdir(data,{recursive:true});const db=new DatabaseSync(path.join(data,'hub.sqlite'));db.exec('CREATE TABLE IF NOT EXISTS documents(kind TEXT,id TEXT,value TEXT,PRIMARY KEY(kind,id))');db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?)').run('settings','main',JSON.stringify({libraryDir:path.join(root,'library'),steamPath:'',gamePath:'',browserPath:'',followedTeams:[{id:7020,name:'Spirit'}]}));db.close()
  for(let i=0;i<2;i++){
    await exec(installer,['/S',`/D=${target}`]);await fs.access(path.join(target,'CS Demo Hub.exe'))
    const app=await electron.launch({executablePath:path.join(target,'CS Demo Hub.exe'),args:[],env:{...process.env,CS_DEMO_TEST_DATA:data,CS_DEMO_NO_AUTO_REFRESH:'1',CS_DEMO_NO_AUTO_UPDATE:'1'}})
    try{const page=await app.firstWindow();await page.waitForSelector('.hero');const state=await page.evaluate(()=>window.hub.state());assert.equal(state.settings.followedTeams[0].id,7020);assert.equal(state.settings.libraryDir,path.join(root,'library'));console.log(`INSTALLER_CHECK_PASS ${i===0?'clean install':'in-place reinstall'}: launch and preserved settings`)}finally{await app.close()}
  }
  const entries=await fs.readdir(target);const uninstaller=entries.find(x=>/^Uninstall.*\.exe$/i.test(x));assert.ok(uninstaller);await exec(path.join(target,uninstaller),['/S']);assert.ok((await fs.stat(path.join(data,'hub.sqlite'))).size>0);console.log('UNINSTALL_CHECK_PASS: test data retained')
})().catch(e=>{console.error(e);process.exitCode=1})
