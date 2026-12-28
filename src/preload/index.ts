import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppState, HubAPI } from '../shared/types'
const methods = ['studio','state', 'refresh', 'setBrowser', 'setBrowserMode', 'setAutoRefresh', 'dismissTutorial', 'cachedMatches', 'openResults', 'cancelVerification', 'historyMatches', 'historyTargets', 'searchTeams', 'follow', 'events', 'searchEvents', 'event', 'detail', 'eventForMatch', 'download', 'task', 'chooseDirectory', 'choosePath', 'detect', 'play', 'openFile', 'openHLTV', 'showVerification', 'checkUpdate', 'downloadUpdate', 'installUpdate', 'openReleases', 'suggest', 'deleteFiles', 'favoriteFile', 'setRetention'] as const
const api = Object.fromEntries(methods.map(name => [name, (...args: unknown[]) => ipcRenderer.invoke(`hub:${name}`, ...args)])) as unknown as HubAPI
api.dropped=files=>api.studio('import',{type:'drop',paths:files.map(f=>webUtils.getPathForFile(f)).filter(Boolean)})
api.onState = callback => { const listener = (_event: Electron.IpcRendererEvent, state: AppState): void => callback(state); ipcRenderer.on('hub:state', listener); return () => ipcRenderer.removeListener('hub:state', listener) }
api.onPrompt = fn => {
  const receive=(_:Electron.IpcRendererEvent,value:Parameters<typeof fn>[0])=>fn(value)
  ipcRenderer.on('studio:prompt',receive)
  return ()=>ipcRenderer.removeListener('studio:prompt',receive)
}
api.replyPrompt=(id,ok)=>ipcRenderer.send('studio:answer',id,ok)
contextBridge.exposeInMainWorld('hub', api)
