import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { Updates } from '../src/main/updates'

class Driver extends EventEmitter {
  autoDownload = true; autoInstallOnAppQuit = true; allowPrerelease = true; allowDowngrade = true
  checkForUpdates = vi.fn(async () => { this.emit('update-available', { version: '1.2.0' }) })
  downloadUpdate = vi.fn(async () => { this.emit('download-progress', { percent: 60, transferred: 6, total: 10 }); this.emit('update-downloaded', { version: '1.2.0' }) })
  quitAndInstall = vi.fn()
}
describe('manual-confirmation updates', () => {
  it('finds a release without downloading or installing, then downloads only when requested', async () => {
    const driver = new Driver(); const changed = vi.fn(); const updates = new Updates(driver, true, changed, vi.fn())
    expect(driver.autoDownload).toBe(false); expect(driver.autoInstallOnAppQuit).toBe(false)
    expect(driver.allowDowngrade).toBe(false); expect(driver.allowPrerelease).toBe(false)
    await updates.check(); expect(updates.state).toMatchObject({ status: 'available', version: '1.2.0' })
    expect(driver.downloadUpdate).not.toHaveBeenCalled(); expect(driver.quitAndInstall).not.toHaveBeenCalled()
    expect(() => updates.install()).toThrow('尚未下载完成')
    await updates.download(); expect(updates.state.status).toBe('downloaded'); expect(driver.quitAndInstall).not.toHaveBeenCalled()
    updates.install(); expect(driver.quitAndInstall).toHaveBeenCalledWith(true, true); expect(changed).toHaveBeenCalled()
  })
  it('preserves the available version after both an error event and promise rejection so download can be retried', async () => {
    const driver = new Driver(); const updates = new Updates(driver, true, vi.fn(), vi.fn()); await updates.check()
    driver.downloadUpdate.mockImplementationOnce(async () => { const e = new Error('network failed'); driver.emit('error', e); throw e })
    await updates.download(); expect(updates.state).toMatchObject({ status: 'error', version: '1.2.0' })
    expect(() => updates.install()).toThrow(); await updates.download(); expect(updates.state.status).toBe('downloaded')
  })
  it('coalesces simultaneous checks, blocks duplicate downloads and does not erase a ready installer', async () => {
    const driver = new Driver(); let finish!: () => void
    driver.checkForUpdates.mockImplementationOnce(() => new Promise<void>(resolve => { finish = () => { driver.emit('update-available', { version: '1.2.0' }); resolve() } }))
    const updates = new Updates(driver, true, vi.fn(), vi.fn()); const a = updates.check(); const b = updates.check()
    expect(driver.checkForUpdates).toHaveBeenCalledTimes(1); finish(); await Promise.all([a, b])
    driver.downloadUpdate.mockImplementationOnce(() => new Promise<void>(resolve => { finish = () => { driver.emit('update-downloaded', { version: '1.2.0' }); resolve() } }))
    const c = updates.download(); const d = updates.download(); await updates.check(); expect(driver.downloadUpdate).toHaveBeenCalledTimes(1)
    finish(); await Promise.all([c, d]); await updates.check(); expect(updates.state.status).toBe('downloaded'); expect(driver.checkForUpdates).toHaveBeenCalledTimes(1)
  })
  it('reports check failures and can retry; disabled development builds never contact the provider', async () => {
    const driver = new Driver(); const updates = new Updates(driver, true, vi.fn(), vi.fn())
    driver.checkForUpdates.mockRejectedValueOnce(new Error('offline')); await updates.check(); expect(updates.state.status).toBe('error')
    await updates.check(); expect(updates.state.status).toBe('available')
    const disabledDriver = new Driver(); const disabled = new Updates(disabledDriver, false, vi.fn(), vi.fn())
    await disabled.check(); expect(disabled.state.status).toBe('disabled'); expect(disabledDriver.checkForUpdates).not.toHaveBeenCalled()
    await expect(disabled.download()).rejects.toThrow(); expect(() => disabled.install()).toThrow()
  })
})
