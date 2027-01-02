// Executed by HLAE in the dedicated offline movie session only.
(function (job) {
  const name='csdh-'+job.token
  let socket, buffer=[], busy=false
  async function send(data) {
    buffer.push(JSON.stringify(data))
    if (!socket || busy) return
    busy=true
    try {while(buffer.length) await socket.out.send(buffer.shift())} finally {busy=false}
  }
  let step=0, i=0, last=-100, tries=0, frames=0, done=false, ended=false
  let origin=null, travel=0, invalidTake=false
  function setDisplay(clip) {
    const hud=clip.display
    if (!hud || !hud.visible || job.author) {
      mirv.exec("cl_draw_only_deathnotices 0;cl_drawhud_force_deathnotices -1;crosshair 0;cl_drawhud 0")
      return
    }
    // Set a visible personal preset first, then let the replay override it if available.
    mirv.exec("cl_draw_only_deathnotices 0;cl_drawhud 1;cl_drawhud_force_deathnotices 1;cl_drawhud_force_radar 1;crosshair 1")
    mirv.exec("cl_crosshairstyle 4;cl_crosshairsize 2.5;cl_crosshairthickness 0.8;cl_crosshairgap -2;cl_crosshairdot 0;cl_crosshair_t 0;cl_crosshair_drawoutline 1;cl_crosshair_outlinethickness 1;cl_crosshairusealpha 1;cl_crosshairalpha 255;cl_crosshaircolor 1;cl_crosshair_recoil 0")
    mirv.exec("cl_show_observer_crosshair "+(hud.usePlayer?2:0))
  }
  function stop(error) {
    if(done)return
    done=true
    if(step===3) mirv.exec("mirv_streams record end")
    send({type:'finish',error})
    mirv.exec("quit")
  }
  async function start(){
    for(let attempt=0;attempt<3;attempt++){
      try{socket=await mirv.connect_async(job.url);break}
      catch(err){if(attempt===2)throw err}
    }
    await send({type:'hello'})
    mirv.exec("snd_mute_losefocus 0;engine_no_focus_sleep 0;fps_max 240")
    if(job.deferred)mirv.exec("playdemo "+job.demo)
    const cancel=await socket.in.next()
    if(!done)stop("cancelled")
  }
  start().catch(()=>stop("disconnected"))
  let point=null
  const commands=globalThis.studioCommands=[]
  let watching=true,lastId='',watchStart=false
  if(job.mode==='review'){
    const cmd=new AdvancedfxConCommand(()=>{watching=!watching;last=-100;send({type:'toggle',watching})})
    cmd.register('hs_inputs','')
    commands.push(cmd)
  }
  if(job.author){
    for(const [action,cb] of [
      ['point',()=>{if(point)send({type:'point',key:point})}],
      ['save',()=>{send({type:'saved'});stop('')}]
    ]){
      const cmd=new AdvancedfxConCommand(cb)
      cmd.register('hs_'+action,'')
      commands.push(cmd)
    }
  }
  mirv.events.recordStart.on(name,e=>send({type:'record',i,dir:e.takeFolder}))
  mirv.events.recordEnd.on(name,()=>{ended=true;if(!invalidTake&&!done)send({type:'end',i})})
  mirv.events.cViewRenderSetupView.on(name,e=>{
    if(done||!socket||!mirv.isPlayingDemo())return
    try {
      const t=mirv.getDemoTick(),file=mirv.getDemoFilePath()||''
      if(t==null||t<1)return
      if(!file.toLowerCase().endsWith(job.demo.toLowerCase()))return stop('wrong demo')
      if(job.mode==='review'){
        if(!watchStart){watchStart=true;mirv.exec('bind F9 "hs_inputs";spec_show_xray 0;voice_modenable 0;tv_nochat 1')}
        if(!watching)return
        const local=mirv.getEntityFromSplitScreenPlayer(0)
        const entity=h=>mirv.getEntityFromIndex(mirv.getHandleEntryIndex(h))
        const observer=local&&entity(local.getPlayerPawnHandle())
        const viewed=observer&&observer.getObserverMode()===2&&entity(observer.getObserverTargetHandle())
        const ctrl=viewed&&entity(viewed.getPlayerControllerHandle())
        const id=ctrl&&ctrl.isPlayerController()?String(ctrl.getSteamId()):''
        if(t!==last||lastId!==id){last=t;lastId=id;send({type:'watch',t,id})}
        return
      }
      const clip=job.clips[i]
      if(!clip)return stop('')
      if(step===5){
        point={tick:Math.max(clip.start,Math.min(clip.end,t)),...e.currentView}
        if(t>=clip.end&&!mirv.isDemoPaused())mirv.exec("demo_pause")
        return
      }
      if(step===0){
        if(t<30)return
        send({type:'seek',i,t,w:e.width,h:e.height})
        step=1;frames=0;last=-100;tries=0
        // Only this isolated movie process. Actual match movement comes from the server demo.
        if(job.sky)mirv.exec("mirv_sky color "+job.sky.join(' ')+" 255;mirv_sky clouds color "+job.sky.join(' '))
        if(job.serverPlayback)mirv.exec("cl_demo_predict 0")
        mirv.exec("demo_gototick "+Math.max(1,clip.start-Math.ceil(job.rate*4))+";demo_resume")
        return
      }
      if(step===4){if(ended&&frames>=3&&i===job.clips.length-1)return stop('');if(ended&&++frames>24){i++;step=0};return}
      if(step===1){
        if(t<clip.start-job.rate*5||t>clip.start+4)return
        if(++frames<4)return
        let ctrl=mirv.getEntityFromIndex(clip.slot)
        if(!ctrl||!ctrl.isPlayerController()||String(ctrl.getSteamId())!==clip.id){
          if(++tries>120)return stop("player unavailable")
          return
        }
        step=2;frames=0
        mirv.exec((i===0?"demoui;":"")+"spec_autodirector 0;spec_next;spec_show_xray 0;cl_spec_show_bindings 0;tv_nochat 1;voice_modenable 0;demo_resume")
        setDisplay(clip)
        return
      }
      if(step===2){
        if(t-last>job.rate/2){
          last=t
          mirv.exec("spec_player "+clip.slot+";spec_mode 1;spec_show_xray 0;cl_showfps 0;cl_hud_telemetry_frametime_show 0;cl_hud_telemetry_ping_show 0;cl_hud_telemetry_net_misdelivery_show 0;r_show_build_info 0")
          let local=mirv.getEntityFromSplitScreenPlayer(0)
          const entity=h=>mirv.getEntityFromIndex(mirv.getHandleEntryIndex(h))
          const observer=local&&entity(local.getPlayerPawnHandle())
          const viewed=observer&&entity(observer.getObserverTargetHandle())
          tries=viewed&&mirv.getHandleEntryIndex(viewed.getPlayerControllerHandle())===clip.slot&&observer.getObserverMode()===2?1:0
        }
        if(t<clip.start)return
        if(job.author){
          step=5
          mirv.exec('demo_pause;spec_mode 4;bind F5 "hs_point";bind F6 "demo_togglepause";bind F7 "mirv_input camera";bind F8 "hs_save";mirv_input camera')
          send({type:'author'})
          return
        }
        if(!tries)return stop('选手视角未锁定')
        if(t>clip.start+12)return stop('seek missed')
        send({type:'ready',i,t,slot:clip.slot})
        step=3;ended=false;frames=0;origin=null;travel=0
        const dir=job.output+'/shot'+i
        if(i===0&&job.depth){
          mirv.exec('mirv_streams settings add ffmpeg hubDepth "-vf {QUOTE}geq=lum=\'0.125+p(X,Y)/4096\',scale=320:180:flags=neighbor:in_range=full:out_range=full{QUOTE} -pix_fmt gray16le -f rawvideo {QUOTE}{AFX_STREAM_PATH}/depth.raw{QUOTE}"')
          mirv.exec('mirv_streams settings add ffmpeg hubClean "-vf scale=640:360 -pix_fmt rgb24 -f rawvideo {QUOTE}{AFX_STREAM_PATH}/world.raw{QUOTE}";mirv_streams add normal world;mirv_streams edit world capture beforeUi;mirv_streams edit world settings hubClean')
          mirv.exec("mirv_streams add normal z;mirv_streams edit z capture beforeUi;mirv_streams edit z captureType depthF;mirv_streams edit z depthChannels gray;mirv_streams edit z depthMode pyramidalLinear;mirv_streams edit z depthVal 0;mirv_streams edit z depthValMax 4096;mirv_streams edit z settings hubDepth")
        }
        const monitor=job.mode==='monitor'?' -vf fps=8,scale=640:360 -q:v 5 -threads 1 -update 1 -atomic_writing 1 -f image2 {QUOTE}{AFX_STREAM_PATH}/live.jpg{QUOTE}':''
        if(i===0)mirv.exec('mirv_streams settings add ffmpeg hubFilm "-c:v '+(job.gpu?'h264_nvenc -preset p4 -b:v '+(job.fps>=120?'100M':'65M'):'libx264 -preset veryfast -crf 16')+' -pix_fmt yuv420p {QUOTE}{AFX_STREAM_PATH}/video.mp4{QUOTE}'+monitor+'"')
        mirv.exec('mirv_streams record name "'+dir+'";mirv_streams record fps '+job.fps+';mirv_streams record startMovieWav 1;mirv_streams record screen enabled 1;mirv_streams settings edit afxDefault settings hubFilm;mirv_streams record start')
      }
      if(step===3){
        frames++
        if(t-last>=8||frames===1){last=t;send({type:'progress',i,t,frames})}
        if(clip.checkTravel && t>=clip.start+job.rate*0.25 && t<=clip.end-job.rate*0.25){
          const v=e.currentView
          if(!origin)origin={x:v.x,y:v.y}
          travel=Math.max(travel,Math.hypot(v.x-origin.x,v.y-origin.y))
        }
        let shotView=e.currentView
        if(clip.keys.length>0){
          const keys=clip.keys
          let j=1;while(j<keys.length-1&&keys[j].tick<t)j++
          const a=keys[j-1],b=keys[j]
          let u=Math.max(0,Math.min(1,(t-a.tick)/(b.tick-a.tick)));if(clip.manual)u=u*u*(3-2*u)
          const view={}
          for(const k of ['x','y','z','rX','rY','rZ','fov']){
            let diff=b[k]-a[k];if(k[0]==='r')diff=((diff+540)%360)-180
            view[k]=a[k]+u*diff
          }
          e.result=view
          shotView=view
        }
        if(job.reflections && shotView){
          const v=shotView
          send({type:'view',i,frame:frames-1,pose:[v.x,v.y,v.z,v.rX,v.rY,v.rZ,v.fov]})
        }
        if(t>=clip.end){
          if(clip.checkTravel&&origin&&travel<3){
            invalidTake=true
            return stop('第 '+(i+1)+' 段选手已移动，但第一视角停滞，请重新录制')
          }
          step=4;frames=0;mirv.exec("mirv_streams record end")
        }
      }
    }catch(err){stop(String(err))}
  })
})(/*SESSION*/);
