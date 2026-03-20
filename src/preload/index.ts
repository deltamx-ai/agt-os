import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

type Callback = (...args: unknown[]) => void

// Keep a map of user callbacks to their wrapped versions so removeListener works
// with contextBridge (which wraps functions, breaking reference equality).
const listenerMap = new WeakMap<Callback, (event: IpcRendererEvent, ...args: unknown[]) => void>()

function getWrapped(func: Callback) {
  let wrapped = listenerMap.get(func)
  if (!wrapped) {
    wrapped = (_event: IpcRendererEvent, ...args: unknown[]) => func(...args)
    listenerMap.set(func, wrapped)
  }
  return wrapped
}

const api = {
  ipcRenderer: {
    send: (channel: string, data: unknown) => ipcRenderer.send(channel, data),
    on: (channel: string, func: Callback) => {
      ipcRenderer.on(channel, getWrapped(func))
    },
    invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
    removeListener: (channel: string, func: Callback) => {
      const wrapped = listenerMap.get(func)
      if (wrapped) {
        ipcRenderer.removeListener(channel, wrapped)
      }
    }
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-expect-error define in dts
  window.electron = api
}
