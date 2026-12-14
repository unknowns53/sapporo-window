# 札幌の夕日の窓：壁紙の仕組みを組み込む。この PC のこのユーザーだけに、管理者の権限なしで登録する
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $env:LOCALAPPDATA 'SapporoWindow'
$taskName = 'SapporoWindowWallpaper'
$script = Join-Path $dest 'update-wallpaper.ps1'
$log = Join-Path $dest 'last-run.log'
$stamp = Join-Path $dest 'last-render.txt'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name

function Register-Wallpaper([bool]$silent) {
  $psArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  # conhost の --headless で動かすと、15分ごとに黒い窓が一瞬出るのを防げる
  if ($silent) { $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe $psArgs" }
  else { $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $psArgs }
  # 5分ごとに画面の並びを確かめる（描き直すのは並びが変わったときと15分おき）。サインインとスリープ明けにもすぐ描き直す
  $every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
  $extra = @()
  try { $t = New-ScheduledTaskTrigger -AtLogOn -User $user; $t.Delay = 'PT30S'; $extra += $t } catch { }
  try {
    $cls = Get-CimClass -ClassName MSFT_TaskEventTrigger -Namespace Root/Microsoft/Windows/TaskScheduler
    $t = New-CimInstance -CimClass $cls -ClientOnly
    $t.Enabled = $true; $t.Delay = 'PT20S'
    $t.Subscription = '<QueryList><Query Id="0" Path="System"><Select Path="System">*[System[Provider[@Name=''Microsoft-Windows-Power-Troubleshooter''] and EventID=1]]</Select></Query></QueryList>'
    $extra += $t
  } catch { }
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
  $desc = '札幌の夕日の窓：今の天気の絵を描き出して、画面ごとに壁紙にする'
  # サインインやスリープ明けのきっかけが登録できない PC では、5分ごとの確かめだけにする
  try { Register-ScheduledTask -TaskName $taskName -Action $action -Trigger (@($every) + $extra) -Principal $principal -Settings $settings -Description $desc -Force | Out-Null; return $true }
  catch { Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $every -Principal $principal -Settings $settings -Description $desc -Force | Out-Null; return $false }
}
function Test-Run {
  $before = if (Test-Path $log) { (Get-Item $log).LastWriteTime } else { [datetime]::MinValue }
  # 前に描いた記録が新しいと描き直しを飛ばすので、試しの1枚の前に消しておく
  if (Test-Path $stamp) { Remove-Item $stamp -Force }
  Start-ScheduledTask -TaskName $taskName
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 1
    if ((Test-Path $log) -and (Get-Item $log).LastWriteTime -gt $before) { return $true }
  }
  return $false
}

try {
  Write-Host ''
  Write-Host '札幌の夕日の窓を壁紙に組み込むね。'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach ($f in 'sapporo-window.html', 'update-wallpaper.ps1') { Copy-Item -Path (Join-Path $src $f) -Destination $dest -Force }
  Get-ChildItem -Path $dest -File | Unblock-File
  Write-Host ('ファイルを置いた場所：{0}' -f $dest)

  $full = Register-Wallpaper $true
  if ($full) { Write-Host '描き直しの予定を登録したよ（15分おき、画面の並びが変わったとき、サインインとスリープ明け）。' }
  else { Write-Host '描き直しの予定を登録したよ（15分おきと、画面の並びが変わったとき。サインインとスリープ明けのきっかけはこの PC では登録できなかった）。' }
  Write-Host '最初の1枚を今描いてみるね（30秒くらい）…'
  if (-not (Test-Run)) {
    Write-Host '静かに動かすやり方がこの PC では動かなかったので、普通のやり方で登録し直すね（ときどき黒い窓が一瞬出るかも）…'
    [void](Register-Wallpaper $false)
    if (-not (Test-Run)) { throw '予定に登録した描き直しが動かなかった' }
  }
  Write-Host ''
  Get-Content -Path $log -Encoding UTF8 | ForEach-Object { Write-Host $_ }
  Write-Host ''
  if ((Get-Content -Path $log -Encoding UTF8 -Raw) -match 'うまくいかなかった') {
    Write-Host '描き直しは登録できたけど、絵の描き出しで止まったみたい。上の行を教えてね。'
  } else {
    Write-Host 'できたよ。デスクトップを見てみて。画面ごとに切り分けて貼ってあるよ。'
  }
} catch {
  Write-Host ''
  Write-Host ('うまくいかなかった：{0}' -f $_.Exception.Message)
  Write-Host 'この画面の文字をそのまま教えてね。'
}
