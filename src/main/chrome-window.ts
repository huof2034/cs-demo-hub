import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export interface ChromeWindowState { matched: number; visible: number }

/** Only top-level Chrome windows belonging to the process we launched are affected. */
export async function chromeWindow(pid: number, action: 'hide' | 'show' | 'query'): Promise<ChromeWindowState> {
  if (!Number.isSafeInteger(pid) || pid <= 0 || !['hide', 'show', 'query'].includes(action)) throw new Error('无效的专用浏览器窗口')
  const script = `
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CSDemoChromeWindow {
  public delegate bool EnumProc(IntPtr handle, IntPtr data);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr data);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint process);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr handle, StringBuilder name, int count);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr handle, uint command);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr handle);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr handle, int command);
  public static int[] Apply(uint process, int command) {
    int matched = 0, visible = 0;
    EnumWindows((handle, data) => {
      uint owner; GetWindowThreadProcessId(handle, out owner);
      if (owner != process || GetWindow(handle, 4) != IntPtr.Zero) return true;
      var name = new StringBuilder(256); GetClassName(handle, name, name.Capacity);
      if (name.ToString() != "Chrome_WidgetWin_1") return true;
      matched++;
      if (command >= 0) ShowWindow(handle, command);
      if (IsWindowVisible(handle)) visible++;
      return true;
    }, IntPtr.Zero);
    return new int[] { matched, visible };
  }
}
'@
$result = [CSDemoChromeWindow]::Apply(${pid}, ${action === 'hide' ? 0 : action === 'show' ? 9 : -1})
@{ matched = $result[0]; visible = $result[1] } | ConvertTo-Json -Compress
`
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10_000, maxBuffer: 32 * 1024 })
  return JSON.parse(stdout.trim()) as ChromeWindowState
}
