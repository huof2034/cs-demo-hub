import { contextBridge, ipcRenderer } from 'electron'
import type { AppState, HubAPI } from '../shared/types'
const methods = ['state', 'refresh', 'searchTeams', 'follow', 'events', 'searchEvents', 'event', 'detail', 'eventForMatch', 'download', 'task', 'chooseDirectory', 'choosePath', 'detect', 'play', 'openFile', 'openHLTV', 'showVerification', 'checkUpdate', 'downloadUpdate', 'installUpdate', 'openReleases', 'suggest', 'deleteFiles', 'favoriteFile', 'setRetention'] as const
const api = Object.fromEntries(methods.map(name => [name, (...args: unknown[]) => ipcRenderer.invoke(`hub:${name}`, ...args)])) as unknown as HubAPI
api.onState = callback => { const listener = (_event: Electron.IpcRendererEvent, state: AppState): void => callback(state); ipcRenderer.on('hub:state', listener); return () => ipcRenderer.removeListener('hub:state', listener) }
contextBridge.exposeInMainWorld('hub', api)
