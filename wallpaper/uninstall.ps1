# 札幌の夕日の窓：自動更新の仕組みをアンインストールする。現在の壁紙は変更しない
$taskName = 'SapporoWindowWallpaper'
$dest = Join-Path $env:LOCALAPPDATA 'SapporoWindow'
Write-Host ''
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Write-Host '自動更新のタスクを削除しました。'
if ((Split-Path -Leaf $dest) -eq 'SapporoWindow' -and (Test-Path $dest)) {
  Start-Sleep -Seconds 2
  Remove-Item -Path $dest -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $dest) { Write-Host ('一部のファイルが使用中のため削除できませんでした。後で {0} を手動で削除してください。' -f $dest) }
  else { Write-Host ('{0} を削除しました。' -f $dest) }
}
Write-Host '現在の壁紙はそのまま残ります。変更する場合は、Windows の設定の「個人用設定」→「背景」から選択してください。'
