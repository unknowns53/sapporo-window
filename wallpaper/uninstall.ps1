# 札幌の夕日の窓：壁紙の仕組みを外す。いま映っている壁紙はそのまま残る
$taskName = 'SapporoWindowWallpaper'
$dest = Join-Path $env:LOCALAPPDATA 'SapporoWindow'
Write-Host ''
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Write-Host '描き直しの予定を止めたよ。'
if ((Split-Path -Leaf $dest) -eq 'SapporoWindow' -and (Test-Path $dest)) {
  Start-Sleep -Seconds 2
  Remove-Item -Path $dest -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $dest) { Write-Host ('一部のファイルが使用中で消せなかった。あとで {0} を消してね。' -f $dest) }
  else { Write-Host ('{0} を消したよ。' -f $dest) }
}
Write-Host 'いまの壁紙はそのまま残るから、変えたいときは Windows の設定の「個人用設定」→「背景」で選んでね。'
