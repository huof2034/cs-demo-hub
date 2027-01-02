param([string]$GameExe,[string]$Demo,[string]$Mode,[int]$Parent,[string]$Flag)
$ErrorActionPreference='Stop'
if($Demo -notmatch '^hs2_[0-9a-f]{32}\.dem$'){exit 2}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HubWindow{
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int cmd);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h,ref Point p);
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
 public struct Rect{public int left,top,right,bottom;}
 public struct Point{public int x,y;}
}
"@
$null=[HubWindow]::SetProcessDPIAware()
$scriptPath=$Flag.Substring(0,$Flag.Length-6).Replace('\','/')
$scriptArg='\+mirv_script_load\s+"?'+[regex]::Escape($scriptPath)+'"?(?:\s|$)'
$hidden=$false
$h=[IntPtr]::Zero
function Test-SessionWindow{
 [uint32]$owner=0
 $null=[HubWindow]::GetWindowThreadProcessId($h,[ref]$owner)
 return $owner -eq $proc.Id -and !$proc.HasExited
}
[Console]::WriteLine('observer')
try{
 while((Test-Path -LiteralPath $Flag) -and (Get-Process -Id $Parent -ErrorAction SilentlyContinue)){
  if(!$proc){
    $item=Get-CimInstance Win32_Process -Filter "Name='cs2.exe'" | Where-Object {
      $_.ExecutablePath -eq $GameExe -and $_.CommandLine -match '(?:^|\s)-insecure(?:\s|$)' -and $_.CommandLine -match '(?:^|\s)-afxDisableSteamStorage(?:\s|$)' -and (
        $_.CommandLine -match ('\+playdemo\s+'+[regex]::Escape($Demo)+'(?:\s|$)') -or
        $_.CommandLine.Replace('\','/') -match $scriptArg
      )
    }|Select-Object -First 1
    if($item){
      $proc=Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
      if(!$proc){[Console]::WriteLine('exited unknown');return}
      if($proc.StartTime -gt $item.CreationDate.AddSeconds(1)){$proc=$null;continue}
      try{$null=$proc.Handle}catch{}
      [Console]::WriteLine('started')
    }
  }
  if($proc){
    if($proc.HasExited){
      $code='unknown'
      try{if($null -ne $proc.ExitCode){$code='0x'+$proc.ExitCode.ToString('X8')}}catch{}
      [Console]::WriteLine("exited $code")
      return
    }
    if(!$h.ToInt64()){$proc.Refresh();$h=$proc.MainWindowHandle}
    if($h.ToInt64() -and (Test-SessionWindow)){
      if(!$seenWindow){[Console]::WriteLine('window');$seenWindow=$true}
      if($Mode -eq 'review'){
        $rect=New-Object HubWindow+Rect
        $pt=New-Object HubWindow+Point
        if([HubWindow]::GetForegroundWindow() -eq $h -and [HubWindow]::GetClientRect($h,[ref]$rect) -and [HubWindow]::ClientToScreen($h,[ref]$pt)){
          $info="bounds $($pt.x) $($pt.y) $($rect.right) $($rect.bottom)"
        }else{$info='unfocused'}
        if($info -ne $last){[Console]::WriteLine($info);$last=$info}
      }elseif($Mode -in @('background','monitor') -and [HubWindow]::IsWindowVisible($h) -and (Test-Path -LiteralPath ($Flag+'.hide'))){
        $null=[HubWindow]::ShowWindowAsync($h,0)
        $hidden=$true
      }elseif($hidden -and !$reported){[Console]::WriteLine('hidden');$reported=$true}
    }
  }
  Start-Sleep -Milliseconds 160
 }
}finally{
 if($hidden -and (Test-SessionWindow)){$null=[HubWindow]::ShowWindowAsync($h,8);[Console]::WriteLine('restored')}
}