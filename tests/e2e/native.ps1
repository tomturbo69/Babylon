# Drives the native Windows UI that the editor opens. Touches only windows of the given process or folder.
param([string]$Action, [int]$ProcessId, [string]$Path)
$ErrorActionPreference = 'Stop'
if ($Action -eq 'pick-folder') {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $A = [Windows.Automation.AutomationElement]; $T = [Windows.Automation.TreeScope]
  function Same($property, $value) { New-Object Windows.Automation.PropertyCondition($property, $value) }
  function Both($a, $b) { New-Object Windows.Automation.AndCondition($a, $b) }
  $own = Same $A::ProcessIdProperty $ProcessId
  $isDialog = Both $own (Same $A::ClassNameProperty '#32770')
  $end = (Get-Date).AddSeconds(15); $edit = $null
  while (-not $edit) {
    if ((Get-Date) -gt $end) { throw 'no folder dialog' }
    foreach ($top in $A::RootElement.FindAll($T::Children, $own)) {
      $dialog = if ($top.Current.ClassName -eq '#32770') { $top } else { $top.FindFirst($T::Children, $isDialog) }
      if ($dialog) { $edit = $dialog.FindFirst($T::Descendants, (Both (Same $A::AutomationIdProperty '1152') (Same $A::ClassNameProperty 'Edit'))) }
      if ($edit) { break }
    }
    Start-Sleep -Milliseconds 150
  }
  # Plain window messages: these classic controls do not always offer UI Automation patterns.
  $user32 = Add-Type -PassThru -Name User32 -Namespace Native -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, string l);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
'@
  $ok = $dialog.FindFirst($T::Children, (Both (Same $A::AutomationIdProperty '1') (Same $A::ClassNameProperty 'Button')))
  [void]$user32::SendMessage([IntPtr]$edit.Current.NativeWindowHandle, 0x000C, [IntPtr]::Zero, $Path) # WM_SETTEXT
  [void]$user32::PostMessage([IntPtr]$ok.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) # BM_CLICK
}
elseif ($Action -eq 'close-explorer') {
  $shell = New-Object -ComObject Shell.Application
  $end = (Get-Date).AddSeconds(15)
  for (;;) {
    $all = @($shell.Windows() | Where-Object { $_ })
    $mine = @($all | Where-Object { try { $_.Document.Folder.Self.Path -eq $Path } catch { $false } })
    if ($mine) { break }
    if ((Get-Date) -gt $end) { throw "no Explorer window shows $Path" }
    Start-Sleep -Milliseconds 200
  }
  # A window that also holds other tabs belongs to the user.
  if (@($all | Where-Object { $_.HWND -eq $mine[0].HWND }).Count -gt 1) { 'left open: it is a tab in an existing window' } else { $mine[0].Quit(); 'opened and closed' }
}
elseif ($Action -eq 'stop-game') {
  $end = (Get-Date).AddSeconds(15)
  while (-not ($game = Get-Process | Where-Object { $_.Path -eq $Path })) { if ((Get-Date) -gt $end) { throw "$Path is not running" }; Start-Sleep -Milliseconds 200 }
  while (-not $game.MainWindowHandle -or $game.MainWindowHandle -eq 0) { if ((Get-Date) -gt $end) { throw 'the game has no window' }; Start-Sleep -Milliseconds 200; $game.Refresh() }
  Start-Sleep -Seconds 2
  if ($game.HasExited) { throw 'the game closed by itself' }
  $title = $game.MainWindowTitle
  [void]$game.CloseMainWindow()
  if (-not $game.WaitForExit(8000)) { $game.Kill(); throw 'the game ignored the close button' }
  "window '$title' ran and closed"
}
