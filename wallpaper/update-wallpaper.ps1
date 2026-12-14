# 札幌の夕日の窓：今の天気の絵を描き出して壁紙にする。タスク スケジューラから5分ごとに呼ばれ、
# 画面の並びが変わったときか、前に描いてから14分たったときだけ描き直す
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $here 'last-run.log'
$stamp = Join-Path $here 'last-render.txt'
$lines = New-Object System.Collections.Generic.List[string]
function Note([string]$s) { $lines.Add(('{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $s)) }
$failed = $false; $skipped = $false

try {
  # 並びが前と同じで、描いてから間もなければ何もしない（記録も残さない）。5分ごとに呼ばれるので、
  # ここまでは C# の組み立てをせず、すぐ読める画面の一覧だけで見比べる
  Add-Type -AssemblyName System.Windows.Forms
  $sig = (([Windows.Forms.Screen]::AllScreens | ForEach-Object { '{0}:{1}' -f $_.DeviceName, $_.Bounds }) -join ';')
  if ((Test-Path $stamp) -and ((Get-Date) - (Get-Item $stamp).LastWriteTime).TotalMinutes -lt 14 -and
      ([IO.File]::ReadAllText($stamp).Trim() -eq $sig)) { $skipped = $true; return }

  if (-not ('SapporoWin' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class SapporoWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool SystemParametersInfo(int action, int param, string value, int flags);
}
[StructLayout(LayoutKind.Sequential)] public struct SapporoRect { public int Left, Top, Right, Bottom; }
// Windows 8 以降の IDesktopWallpaper。画面ごとに別の絵を貼れる。メソッドの並びは shobjidl.h の順のまま
[ComImport, Guid("B92B56A9-8B55-4E14-9A89-0199BBB6F93B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ISapporoDesktopWallpaper {
  void SetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string monitorID, [MarshalAs(UnmanagedType.LPWStr)] string wallpaper);
  [return: MarshalAs(UnmanagedType.LPWStr)] string GetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string monitorID);
  [return: MarshalAs(UnmanagedType.LPWStr)] string GetMonitorDevicePathAt(uint monitorIndex);
  uint GetMonitorDevicePathCount();
  void GetMonitorRECT([MarshalAs(UnmanagedType.LPWStr)] string monitorID, out SapporoRect displayRect);
  void SetBackgroundColor(uint color);
  uint GetBackgroundColor();
  void SetPosition(int position);
  int GetPosition();
}
[ComImport, Guid("C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD")] public class SapporoDesktopWallpaperClass { }
public static class SapporoWall {
  static ISapporoDesktopWallpaper Get() { return (ISapporoDesktopWallpaper)new SapporoDesktopWallpaperClass(); }
  // つながっている画面ごとに「左,上,右,下|装置の名前」。外した画面は位置が取れないので入れない
  public static string[] Monitors() {
    var w = Get(); var list = new List<string>(); uint n = w.GetMonitorDevicePathCount();
    for (uint i = 0; i < n; i++) {
      try {
        string id = w.GetMonitorDevicePathAt(i); SapporoRect r; w.GetMonitorRECT(id, out r);
        if (r.Right > r.Left && r.Bottom > r.Top) list.Add(r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom + "|" + id);
      } catch (Exception) { }
    }
    return list.ToArray();
  }
  // 4 は「ページ幅に合わせる（Fill）」
  public static void Set(string id, string path) { var w = Get(); w.SetPosition(4); w.SetWallpaper(id, path); }
}
'@
  }
  Add-Type -AssemblyName System.Drawing

  # 拡大表示（150% など）の設定に関係なく、画面の本当の画素数で描く
  # 画面ごとに拡大率が違っても実寸が取れるよう、まず画面ごとの扱いを頼む（古い Windows では全体の扱いで済ませる）
  $aware = $false
  try { $aware = [SapporoWin]::SetProcessDpiAwarenessContext([IntPtr]::new(-4)) } catch { }
  if (-not $aware) { [void][SapporoWin]::SetProcessDPIAware() }

  # 画面の一覧。取れなければ主画面だけを一枚として扱い、昔ながらの方法で貼る
  $mons = @()
  try {
    foreach ($m in [SapporoWall]::Monitors()) {
      $parts = $m.Split('|', 2); $r = $parts[0].Split(',') | ForEach-Object { [int]$_ }
      $mons += [pscustomobject]@{ L = $r[0]; T = $r[1]; W = $r[2] - $r[0]; H = $r[3] - $r[1]; Id = $parts[1] }
    }
  } catch { Note ('画面ごとの一覧が取れなかった（{0}）' -f $_.Exception.Message) }
  $perMonitor = $mons.Count -ge 1
  if (-not $perMonitor) {
    $mons = @([pscustomobject]@{ L = 0; T = 0; W = [SapporoWin]::GetSystemMetrics(0); H = [SapporoWin]::GetSystemMetrics(1); Id = '' })
  } else {
    # 画面の位置は Windows が実寸で返すはずだけど、拡大率の扱いが食い違うと小さく返ることがある。全体の大きさと比べて直す
    $vw = [SapporoWin]::GetSystemMetrics(78)
    $uw = ($mons | ForEach-Object { $_.L + $_.W } | Measure-Object -Maximum).Maximum - ($mons | ForEach-Object { $_.L } | Measure-Object -Minimum).Minimum
    if ($vw -gt 0 -and $uw -gt 0 -and [math]::Abs($vw / $uw - 1) -gt 0.02) {
      $k = $vw / $uw
      foreach ($m in $mons) { $m.L = [int][math]::Round($m.L * $k); $m.T = [int][math]::Round($m.T * $k); $m.W = [int][math]::Round($m.W * $k); $m.H = [int][math]::Round($m.H * $k) }
    }
  }
  foreach ($m in $mons) { if ($m.W -lt 320 -or $m.H -lt 240) { $m.W = 1920; $m.H = 1080 } }

  # 並び全体を囲む一枚に、画面を本当の並びどおりに置く。地平線は主画面（なければいちばん背の高い画面）の上から6割の高さで、
  # ほかの画面はその高さの線をそのまま通すので、高さや上下の位置が違っても山並みと地平線は継ぎ目でつながる
  $minL = ($mons | ForEach-Object { $_.L } | Measure-Object -Minimum).Minimum
  $minT = ($mons | ForEach-Object { $_.T } | Measure-Object -Minimum).Minimum
  $maxR = ($mons | ForEach-Object { $_.L + $_.W } | Measure-Object -Maximum).Maximum
  $maxB = ($mons | ForEach-Object { $_.T + $_.H } | Measure-Object -Maximum).Maximum
  $w = $maxR - $minL; $h = $maxB - $minT
  $ref = $mons | Where-Object { $_.L -le 0 -and $_.T -le 0 -and $_.L + $_.W -gt 0 -and $_.T + $_.H -gt 0 } | Select-Object -First 1
  if (-not $ref) { $ref = $mons | Sort-Object -Property H -Descending | Select-Object -First 1 }
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $ar = [string]::Format($inv, '{0:0.####}', $w / $ref.H)
  $hz = [string]::Format($inv, '{0:0.####}', ($ref.T - $minT + 0.6 * $ref.H) / $h)

  # 天気はここで取ってきてページに URL で渡す。ページは読み込み中に描き切らないと写真に間に合わないので、自分では取りに行かない
  $q = 'wall=1&ar=' + $ar + '&hz=' + $hz
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $base = 'https://www.jma.go.jp/bosai/amedas/data/'
    $lt = ([string](Invoke-RestMethod -Uri ($base + 'latest_time.txt') -TimeoutSec 20)).Trim()
    if ($lt -notmatch '^(\d{4})-(\d{2})-(\d{2})T(\d{2})') { throw "アメダスの時刻が読めない: $lt" }
    $yy = $Matches[1]; $mm = $Matches[2]; $dd = $Matches[3]
    $hh = '{0:D2}' -f ([int]([math]::Floor([int]$Matches[4] / 3)) * 3)
    $js = Invoke-RestMethod -Uri ('{0}point/14163/{1}{2}{3}_{4}.json' -f $base, $yy, $mm, $dd, $hh) -TimeoutSec 20
    $key = $js.PSObject.Properties.Name | Sort-Object | Select-Object -Last 1
    $last = $js.$key
    function V([string]$f) {
      $v = $last.$f
      if ($null -ne $v -and @($v).Count -ge 1) {
        $x = @($v)[0]
        if ($x -is [ValueType] -and -not ($x -is [bool])) { return [string]::Format($inv, '{0}', $x) }
      }
      return ''
    }
    $label = '{0}/{1} {2}:{3}' -f [int]$key.Substring(4, 2), [int]$key.Substring(6, 2), $key.Substring(8, 2), $key.Substring(10, 2)
    $pairs = [ordered]@{ lb = $label; t = (V 'temp'); p = (V 'precipitation1h'); s = (V 'sun1h'); w = (V 'wind'); wd = (V 'windDirection'); sn = (V 'snow') }
    foreach ($k in $pairs.Keys) { $q += '&' + $k + '=' + [Uri]::EscapeDataString([string]$pairs[$k]) }
    Note ('天気：アメダス札幌 {0}  気温 {1}℃  降水 {2}mm/時  日照 {3}時間  積雪 {4}cm' -f $label, $pairs.t, $pairs.p, $pairs.s, $pairs.sn)
  } catch {
    Note ('アメダスに届かなかったので、晴れとして描く（{0}）' -f $_.Exception.Message)
  }

  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe") |
    Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $edge) {
    $ap = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe' -ErrorAction SilentlyContinue
    if ($ap -and $ap.'(default)' -and (Test-Path $ap.'(default)')) { $edge = $ap.'(default)' }
  }
  if (-not $edge) { throw 'Microsoft Edge が見つからない' }

  $full = Join-Path $here 'render-full.png'
  if (Test-Path $full) { Remove-Item $full -Force }
  $url = ([Uri](Join-Path $here 'sapporo-window.html')).AbsoluteUri + '?' + $q
  # いつもの Edge とぶつからないよう、専用のプロファイルで画面なしに開く
  $prof = Join-Path $here 'edge-profile'
  $argLine = @('--headless', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--force-device-scale-factor=1', "--user-data-dir=`"$prof`"",
    "--window-size=$w,$h", "--screenshot=`"$full`"", "`"$url`"") -join ' '
  $p = Start-Process -FilePath $edge -ArgumentList $argLine -PassThru -WindowStyle Hidden
  try { $p.PriorityClass = 'BelowNormal' } catch { }
  if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch { }; throw 'Edge が2分たっても描き終わらなかった' }
  if (-not (Test-Path $full) -or (Get-Item $full).Length -lt 20000) { throw 'Edge が絵を描き出せなかった' }

  # 一枚の絵から画面ごとに切り出す。Edge が頼んだ大きさで描けなかったときは、比率で切り出して画面の大きさに合わせる
  $src = [Drawing.Bitmap]::FromFile($full)
  $made = @()
  try {
    if ($src.Width -ne $w -or $src.Height -ne $h) { Note ('頼んだ大きさは {0}×{1} だけど、描けた絵は {2}×{3}' -f $w, $h, $src.Width, $src.Height) }
    $sx = $src.Width / $w; $sy = $src.Height / $h
    for ($i = 0; $i -lt $mons.Count; $i++) {
      $m = $mons[$i]
      # 壁紙に設定中の絵を上書きしないよう、画面ごとに2枚を交互に使う
      $a = Join-Path $here ('wall-{0}-a.png' -f $i); $b = Join-Path $here ('wall-{0}-b.png' -f $i)
      $out = $a
      if ((Test-Path $a) -and (-not (Test-Path $b) -or (Get-Item $a).LastWriteTime -gt (Get-Item $b).LastWriteTime)) { $out = $b }
      $dst = [Drawing.Bitmap]::new([int]$m.W, [int]$m.H)
      $g = [Drawing.Graphics]::FromImage($dst)
      try {
        $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
        $from = [Drawing.RectangleF]::new([single](($m.L - $minL) * $sx), [single](($m.T - $minT) * $sy), [single]($m.W * $sx), [single]($m.H * $sy))
        $to = [Drawing.RectangleF]::new([single]0, [single]0, [single]$m.W, [single]$m.H)
        $g.DrawImage($src, $to, $from, [Drawing.GraphicsUnit]::Pixel)
      } finally { $g.Dispose() }
      try { $dst.Save($out, [Drawing.Imaging.ImageFormat]::Png) } finally { $dst.Dispose() }
      $made += $out
    }
  } finally { $src.Dispose() }

  if ($perMonitor) {
    for ($i = 0; $i -lt $mons.Count; $i++) { [SapporoWall]::Set($mons[$i].Id, $made[$i]) }
  } else {
    Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name WallpaperStyle -Value '10'
    Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name TileWallpaper -Value '0'
    if (-not [SapporoWin]::SystemParametersInfo(0x0014, 0, $made[0], 0x03)) { throw '壁紙を設定できなかった' }
  }
  # 前の版が残した一枚もの（スパン用）の絵は、もう使わない
  foreach ($old in 'wall-a.png', 'wall-b.png') { $f = Join-Path $here $old; if (Test-Path $f) { Remove-Item $f -Force -ErrorAction SilentlyContinue } }
  [IO.File]::WriteAllText($stamp, $sig)
  $desc = ($mons | ForEach-Object { '{0}×{1}@({2},{3})' -f $_.W, $_.H, $_.L, $_.T }) -join '、'
  Note ('壁紙を描き直した（画面 {0} 枚：{1}{2}）' -f $mons.Count, $desc, $(if ($perMonitor) { '、画面ごとに貼った' } else { '' }))
} catch {
  Note ('うまくいかなかった：{0}' -f $_.Exception.Message)
  $failed = $true
} finally {
  if (-not $skipped) { $lines | Set-Content -Path $log -Encoding UTF8 }
}
if ($failed) { exit 1 }
