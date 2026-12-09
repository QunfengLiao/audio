import { readFileSync } from 'node:fs'
import electronUpdater, { type CancellationToken, type NsisUpdater } from 'electron-updater'
import { parse } from 'yaml'
import type { UpdateState, UpdateStatus } from '../shared/contracts'

type WindowsUpdater = Pick<NsisUpdater,
  | 'allowDowngrade'
  | 'allowPrerelease'
  | 'autoDownload'
  | 'autoInstallOnAppQuit'
  | 'checkForUpdates'
  | 'disableWebInstaller'
  | 'downloadUpdate'
  | 'on'
  | 'quitAndInstall'
  | 'verifyUpdateCodeSignature'
>

interface AppUpdatesOptions {
  currentVersion: string
  signedUpdater?: { updater: WindowsUpdater; publisherNames: string[] }
  unavailableMessage: string
  isSessionActive(): boolean
  onStatus(status: UpdateStatus): void
}

export class AppUpdates {
  private state: UpdateState
  private downloadToken: CancellationToken | undefined
  private installerPath: string | undefined

  constructor(private readonly options: AppUpdatesOptions) {
    const updater = options.signedUpdater?.updater
    this.state = updater ? { phase: 'idle' } : {
      phase: 'unavailable', message: options.unavailableMessage
    }
    if (!updater) return

    updater.allowDowngrade = false
    updater.allowPrerelease = false
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.disableWebInstaller = true
    updater.on('download-progress', ({ percent }) => {
      if (this.state.phase !== 'downloading') return
      this.setState({ ...this.state, percent: Math.round(percent) })
    })
    updater.on('error', (error) => {
      if (this.installing) this.fail('无法安装更新，请重新检查。', error)
    })
  }

  get status(): UpdateStatus {
    return { ...this.state, currentVersion: this.options.currentVersion }
  }

  get installing(): boolean {
    return this.state.phase === 'installing'
  }

  async check(): Promise<void> {
    const updater = this.options.signedUpdater?.updater
    if (!updater || !['idle', 'up-to-date', 'error'].includes(this.state.phase)) return

    this.setState({ phase: 'checking' })
    try {
      const result = await updater.checkForUpdates()
      if (!result?.isUpdateAvailable) {
        this.setState({ phase: 'up-to-date' })
        return
      }
      const { version, releaseNotes } = result.updateInfo
      const notes = Array.isArray(releaseNotes)
        ? releaseNotes.find((entry) => entry.version === version)?.note
        : releaseNotes
      this.setState({
        phase: 'available',
        release: { version, notes: typeof notes === 'string' ? notes : '' }
      })
    } catch (error) {
      this.fail('无法检查更新，请稍后重试。', error)
    }
  }

  async requestDownload(): Promise<void> {
    if (this.state.phase !== 'available') return
    this.setState({ phase: 'waiting', release: this.state.release })
    await this.downloadWhenIdle()
  }

  async downloadWhenIdle(): Promise<void> {
    const updater = this.options.signedUpdater?.updater
    if (!updater || this.state.phase !== 'waiting' || this.options.isSessionActive()) return

    const { release } = this.state
    const token = new electronUpdater.CancellationToken()
    this.downloadToken = token
    this.setState({ phase: 'downloading', release, percent: 0 })
    try {
      const [installerPath] = await updater.downloadUpdate(token)
      if (!installerPath) throw new Error('No downloaded installer was returned')
      this.installerPath = installerPath
      this.setState({ phase: 'ready', release })
    } catch (error) {
      if (token.cancelled) {
        this.setState({ phase: 'waiting', release })
      } else {
        this.fail('无法下载或校验更新，请重新检查。', error)
      }
    } finally {
      this.downloadToken = undefined
    }
    if (token.cancelled) await this.downloadWhenIdle()
  }

  pauseDownload(): void {
    this.downloadToken?.cancel()
  }

  async install(): Promise<void> {
    const signedUpdater = this.options.signedUpdater
    if (this.options.isSessionActive()) throw new Error('请等转写结束并保存笔记后再更新。')
    if (!signedUpdater || this.state.phase !== 'ready' || !this.installerPath) {
      throw new Error('更新尚未准备好。')
    }

    const { updater, publisherNames } = signedUpdater
    const { release } = this.state
    const installingState = { phase: 'installing', release } as const
    this.setState(installingState)
    try {
      // Cached downloads can bypass the updater's download-time signature check.
      const signatureError = await updater.verifyUpdateCodeSignature(publisherNames, this.installerPath)
      if (this.state !== installingState) return
      if (signatureError !== null) {
        this.setState({ phase: 'error', message: '更新包签名校验失败。', release })
        return
      }
      updater.quitAndInstall(true, true)
    } catch (error) {
      this.fail('无法安装更新，请重新检查。', error)
    }
  }

  private setState(state: UpdateState): void {
    this.state = state
    this.options.onStatus(this.status)
  }

  private fail(message: string, error: unknown): void {
    console.error('App update failed:', error)
    const release = 'release' in this.state ? this.state.release : undefined
    this.setState({ phase: 'error', message, release })
  }
}

export function readUpdatePublisherNames(configPath: string): string[] {
  try {
    const config = parse(readFileSync(configPath, 'utf8')) as { publisherName?: unknown } | null
    const publisherName = config?.publisherName
    const names: unknown[] = Array.isArray(publisherName) ? publisherName : [publisherName]
    return names.every((name): name is string => typeof name === 'string' && name.trim() !== '')
      ? names
      : []
  } catch {
    return []
  }
}
