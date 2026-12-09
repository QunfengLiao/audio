import type { CancellationToken, UpdateCheckResult } from 'electron-updater'
import { describe, expect, it, vi } from 'vitest'
import { AppUpdates } from '../src/main/app-updates'

describe('Windows application updates', () => {
  it('announces releases before downloading and waits for an explicit request and idle time', async () => {
    const { updates, updater, isSessionActive } = makeUpdates()
    isSessionActive.mockReturnValue(true)

    await updates.check()
    expect(updates.status).toEqual({
      phase: 'available',
      currentVersion: '1.0.1',
      release: { version: '1.0.2', notes: '<p>改进更新提示。</p>' }
    })
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(updater.disableWebInstaller).toBe(true)

    isSessionActive.mockReturnValue(false)
    await updates.downloadWhenIdle()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()

    isSessionActive.mockReturnValue(true)
    await updates.requestDownload()
    expect(updates.status.phase).toBe('waiting')
    expect(updater.downloadUpdate).not.toHaveBeenCalled()

    isSessionActive.mockReturnValue(false)
    await updates.downloadWhenIdle()
    expect(updates.status.phase).toBe('ready')
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    isSessionActive.mockReturnValue(true)
    await expect(updates.install()).rejects.toThrow('请等转写结束')
    isSessionActive.mockReturnValue(false)
    await updates.install()

    expect(updater.verifyUpdateCodeSignature).toHaveBeenCalledWith(
      ['CN=Course Notes Publisher'], 'Test-Setup.exe'
    )
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
  })

  it('pauses an in-progress download when a new transcription starts and retries when idle', async () => {
    const { updates, updater, isSessionActive } = makeUpdates()
    updater.downloadUpdate.mockImplementationOnce((token) => token.createPromise(
      () => undefined
    ))

    await updates.check()
    const download = updates.requestDownload()
    await vi.waitFor(() => expect(updates.status.phase).toBe('downloading'))
    await updates.requestDownload()
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)
    isSessionActive.mockReturnValue(true)
    updates.pauseDownload()
    await download
    expect(updates.status.phase).toBe('waiting')

    isSessionActive.mockReturnValue(false)
    await updates.downloadWhenIdle()
    expect(updates.status.phase).toBe('ready')
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2)
  })

  it('refuses to install a cached download whose signature fails validation', async () => {
    const { updates, updater } = makeUpdates()
    await updates.check()
    await updates.requestDownload()
    updater.verifyUpdateCodeSignature.mockResolvedValue('Publisher mismatch')

    await updates.install()

    expect(updates.status).toMatchObject({ phase: 'error', message: '更新包签名校验失败。' })
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('reports the installed version when the updater finds no newer release', async () => {
    const { updates, updater } = makeUpdates()
    updater.checkForUpdates.mockResolvedValue(checkResult('1.0.1', false))

    await updates.check()

    expect(updates.status).toEqual({ phase: 'up-to-date', currentVersion: '1.0.1' })
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
  })

  it('uses the notes for the offered version when the feed includes several releases', async () => {
    const { updates, updater } = makeUpdates()
    const result = checkResult('1.0.3', true)
    result.updateInfo.releaseNotes = [
      { version: '1.0.2', note: '旧版说明' },
      { version: '1.0.3', note: '本次更新说明' }
    ]
    updater.checkForUpdates.mockResolvedValue(result)

    await updates.check()

    expect(updates.status).toMatchObject({
      phase: 'available',
      release: { version: '1.0.3', notes: '本次更新说明' }
    })
  })
})

function makeUpdates() {
  const updater = {
    allowDowngrade: true,
    allowPrerelease: true,
    autoDownload: true,
    autoInstallOnAppQuit: true,
    disableWebInstaller: false,
    checkForUpdates: vi.fn<() => Promise<UpdateCheckResult | null>>()
      .mockResolvedValue(checkResult('1.0.2', true)),
    downloadUpdate: vi.fn<(token: CancellationToken) => Promise<string[]>>().mockResolvedValue([
      'Test-Setup.exe'
    ]),
    on: vi.fn(),
    quitAndInstall: vi.fn(),
    verifyUpdateCodeSignature: vi.fn<() => Promise<string | null>>().mockResolvedValue(null)
  }
  const isSessionActive = vi.fn(() => false)
  const updates = new AppUpdates({
    currentVersion: '1.0.1',
    signedUpdater: { updater, publisherNames: ['CN=Course Notes Publisher'] },
    unavailableMessage: '此构建未配置签名。',
    isSessionActive,
    onStatus: vi.fn()
  })
  return { updates, updater, isSessionActive }
}

function checkResult(version: string, isUpdateAvailable: boolean): UpdateCheckResult {
  const info = {
    version,
    files: [],
    path: 'Test-Setup.exe',
    sha512: '',
    releaseDate: '2026-12-05T00:00:00.000Z',
    releaseNotes: '<p>改进更新提示。</p>'
  }
  return { isUpdateAvailable, updateInfo: info, versionInfo: info }
}
