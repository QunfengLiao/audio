import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type PublicSettings,
  type QwenNotesApi,
  type SaveSettingsRequest,
  type SessionEvent,
  type StartSessionRequest,
  type StartSessionResult,
  type UpdateStatus
} from '../shared/contracts'
import { normalizeRuntimePlatform } from '../shared/runtime-platform'

const api: QwenNotesApi = {
  platform: normalizeRuntimePlatform(process.platform),
  startSession(request: StartSessionRequest): Promise<StartSessionResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.start, request)
  },
  sendAudio(chunk: ArrayBuffer): void {
    ipcRenderer.send(IPC_CHANNELS.audio, chunk)
  },
  stopSession(): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.stop)
  },
  revealNote(notePath: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.reveal, notePath)
  },
  copyTranscript(text: string): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.copy, text)
  },
  getSettings(): Promise<PublicSettings> {
    return ipcRenderer.invoke(IPC_CHANNELS.settingsGet)
  },
  saveSettings(request: SaveSettingsRequest): Promise<PublicSettings> {
    return ipcRenderer.invoke(IPC_CHANNELS.settingsSave, request)
  },
  chooseNoteDirectory(currentPath: string): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.settingsChooseNoteDirectory, currentPath)
  },
  onSessionEvent(listener: (event: SessionEvent) => void): () => void {
    const wrapped = (_electronEvent: Electron.IpcRendererEvent, event: SessionEvent): void => {
      listener(event)
    }
    ipcRenderer.on(IPC_CHANNELS.event, wrapped)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.event, wrapped)
  },
  getUpdateStatus(): Promise<UpdateStatus> {
    return ipcRenderer.invoke(IPC_CHANNELS.updateGetStatus)
  },
  checkForUpdates(): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.updateCheck)
  },
  downloadUpdate(): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.updateDownload)
  },
  installUpdate(): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.updateInstall)
  },
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void {
    const wrapped = (_electronEvent: Electron.IpcRendererEvent, status: UpdateStatus): void => {
      listener(status)
    }
    ipcRenderer.on(IPC_CHANNELS.updateStatus, wrapped)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.updateStatus, wrapped)
  }
}

contextBridge.exposeInMainWorld('qwenNotes', api)
