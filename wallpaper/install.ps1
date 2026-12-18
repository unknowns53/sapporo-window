# 札幌の夕日の窓：壁紙を自動で更新する仕組みをインストールする。管理者権限は不要で、現在のユーザーにだけ登録する
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $env:LOCALAPPDATA 'SapporoWindow'
$taskName = 'SapporoWindowWallpaper'
$script = Join-Path $dest 'update-wallpaper.ps1'
$log = Join-Path $dest 'last-run.log'
$stamp = Join-Path $dest 'last-render.txt'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name

# 配布用の zip にはできあがったページが入っている。リポジトリの wallpaper フォルダから実行したときは、
# 隣の src の部品をここで一枚に組み立てる（tools/build.py と同じ手順）。Python やビルドなしでブランチの版を試せるようにするため
function Install-Page {
  $built = Join-Path $src 'sapporo-window.html'
  $parts = Join-Path (Split-Path -Parent $src) 'src'
  $out = Join-Path $dest 'sapporo-window.html'
  if (Test-Path $built) { Copy-Item -Path $built -Destination $dest -Force; return }
  if (-not (Test-Path (Join-Path $parts 'page.html'))) {
    throw 'sapporo-window.html が見つかりません。配布用の zip を展開したフォルダか、リポジトリの wallpaper フォルダから実行してください'
  }
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $page = [IO.File]::ReadAllText((Join-Path $parts 'page.html'), $utf8).Replace("`r`n", "`n")
  $marks = [ordered]@{ '/*PAINT*/' = 'paint.js'; '/*CORE*/' = 'core.js'; '/*RIDGE*/' = 'ridge0.js'; '/*UI*/' = 'ui.js' }
  foreach ($mark in $marks.Keys) {
    $text = [IO.File]::ReadAllText((Join-Path $parts $marks[$mark]), $utf8).Replace("`r`n", "`n")
    # 部品はそのまま <script> の中に入るので、閉じタグが混じるとページが壊れる
    if ($text.IndexOf('</script', [StringComparison]::OrdinalIgnoreCase) -ge 0) { throw ('{0} に </script が含まれています' -f $marks[$mark]) }
    if ([regex]::Matches($page, [regex]::Escape($mark)).Count -ne 1) { throw ('page.html に {0} がちょうど1か所ありません' -f $mark) }
    $page = $page.Replace($mark, $text)
  }
  [IO.File]::WriteAllText($out, $page, $utf8)
  Write-Host 'src の部品からページを組み立てました。'
}

function Register-Wallpaper([bool]$silent) {
  $psArgs = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  # conhost の --headless 経由で起動すると、実行のたびにコンソール画面が一瞬表示されるのを防げる
  if ($silent) { $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe $psArgs" }
  else { $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $psArgs }
  # 5分ごとに画面構成を確認する（再描画は構成が変わったときと約15分ごと）。サインイン時とスリープ解除時にも再描画する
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
  $desc = '札幌の夕日の窓：現在の天気に合わせた絵を描画し、画面ごとに壁紙として設定します'
  # サインイン時・スリープ解除時のトリガーを登録できない環境では、5分ごとの確認のみで登録する
  try { Register-ScheduledTask -TaskName $taskName -Action $action -Trigger (@($every) + $extra) -Principal $principal -Settings $settings -Description $desc -Force | Out-Null; return $true }
  catch { Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $every -Principal $principal -Settings $settings -Description $desc -Force | Out-Null; return $false }
}
function Test-Run {
  $before = if (Test-Path $log) { (Get-Item $log).LastWriteTime } else { [datetime]::MinValue }
  # 直前の描画記録が新しいと再描画が省略されるため、試験実行の前に削除する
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
  Write-Host '札幌の夕日の窓をインストールします。'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  Install-Page
  Copy-Item -Path (Join-Path $src 'update-wallpaper.ps1') -Destination $dest -Force
  Get-ChildItem -Path $dest -File | Unblock-File
  Write-Host ('インストール先：{0}' -f $dest)

  $full = Register-Wallpaper $true
  if ($full) { Write-Host '自動更新のタスクを登録しました（約15分ごと、画面構成の変更時、サインイン時、スリープ解除時）。' }
  else { Write-Host '自動更新のタスクを登録しました（約15分ごと、画面構成の変更時）。この環境ではサインイン時とスリープ解除時のトリガーを登録できませんでした。' }
  Write-Host '初回の描画を実行しています（30秒ほどかかります）...'
  if (-not (Test-Run)) {
    Write-Host 'この環境では非表示での実行ができなかったため、通常の方法で登録し直します（更新時にコンソール画面が一瞬表示されることがあります）...'
    [void](Register-Wallpaper $false)
    if (-not (Test-Run)) { throw '登録したタスクが実行されませんでした' }
  }
  Write-Host ''
  Get-Content -Path $log -Encoding UTF8 | ForEach-Object { Write-Host $_ }
  Write-Host ''
  if ((Get-Content -Path $log -Encoding UTF8 -Raw) -match 'エラー：') {
    Write-Host 'タスクは登録されましたが、壁紙の描画中にエラーが発生しました。上のログを確認してください。'
  } else {
    Write-Host 'インストールが完了しました。壁紙が画面ごとに設定されています。'
  }
} catch {
  Write-Host ''
  Write-Host ('インストールに失敗しました：{0}' -f $_.Exception.Message)
  Write-Host '上のメッセージを確認してください。'
}
