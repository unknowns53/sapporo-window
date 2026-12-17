# 札幌の夕日の窓：現在の天気に合わせた絵を描画して壁紙に設定する。タスク スケジューラから5分ごとに呼ばれ、
# 画面構成が変わったとき、または前回の描画から14分以上たったときだけ再描画する。
# ただしキーボードとマウスの操作が3分以上ないあいだは再描画しない
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $here 'last-run.log'
$stamp = Join-Path $here 'last-render.txt'
$lines = New-Object System.Collections.Generic.List[string]
function Note([string]$s) { $lines.Add(('{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $s)) }
$failed = $false; $skipped = $false

try {
  # 画面構成が前回と同じで描画から間もなければ何もしない（ログも書かない）。5分ごとに呼ばれるため、
  # この判定は C# のコンパイルを伴わない画面一覧だけで行う
  Add-Type -AssemblyName System.Windows.Forms
  $sig = (([Windows.Forms.Screen]::AllScreens | ForEach-Object { '{0}:{1}' -f $_.DeviceName, $_.Bounds }) -join ';')
  if ((Test-Path $stamp) -and ((Get-Date) - (Get-Item $stamp).LastWriteTime).TotalMinutes -lt 14 -and
      ([IO.File]::ReadAllText($stamp).Trim() -eq $sig)) { $skipped = $true; return }

  # 無操作のあいだは何もしない（ログも書かない）。モニタが省電力で消えると Windows から見える画面構成が変わり、
  # そこで壁紙を設定し直すとモニタが復帰して自動の画面オフが効かなくなるため。操作が戻れば次の確認で再描画される。
  # 描画記録がないとき（インストール直後の試験実行と初回）は、無操作でも描画する
  if (Test-Path $stamp) {
    if (-not ('SapporoIdle' -as [type])) {
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SapporoIdle {
  [StructLayout(LayoutKind.Sequential)] struct LastInputInfo { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInputInfo info);
  // このセッションで最後にキーボードかマウスが操作されてからのミリ秒。取得できなければ 0。
  // dwTime は GetTickCount と同じ 32 ビットの値なので、符号なしの引き算にすると約49.7日ごとの桁あふれをまたいでも正しい差になる
  public static uint Milliseconds() {
    var li = new LastInputInfo(); li.cbSize = (uint)Marshal.SizeOf(typeof(LastInputInfo));
    if (!GetLastInputInfo(ref li)) return 0;
    return unchecked((uint)Environment.TickCount - li.dwTime);
  }
}
'@
    }
    if ([SapporoIdle]::Milliseconds() -ge 180000) { $skipped = $true; return }
  }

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
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(SapporoPoint pt, uint flags);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint dpiX, out uint dpiY);
  // 点を含む画面の、表示スケール込みの DPI。取得できない Windows では 0 を返す
  public static int Dpi(int x, int y) {
    try {
      SapporoPoint p; p.X = x; p.Y = y; uint dx, dy;
      return GetDpiForMonitor(MonitorFromPoint(p, 2), 0, out dx, out dy) == 0 ? (int)dx : 0;
    } catch (Exception) { return 0; }
  }
}
[StructLayout(LayoutKind.Sequential)] public struct SapporoRect { public int Left, Top, Right, Bottom; }
[StructLayout(LayoutKind.Sequential)] public struct SapporoPoint { public int X, Y; }
// Windows 8 以降の IDesktopWallpaper。画面ごとに別の画像を設定できる。メソッドの順序は shobjidl.h の宣言順に合わせる必要がある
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
  // 接続中の画面ごとに「左,上,右,下|デバイスパス」を返す。切断された画面は位置が取得できないため除外する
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
  // 4 は DWPOS_FILL（画面を埋めるように拡大）
  public static void Set(string id, string path) { var w = Get(); w.SetPosition(4); w.SetWallpaper(id, path); }
}
'@
  }
  Add-Type -AssemblyName System.Drawing

  # 表示スケール（150% など）に関係なく、実際の画素数で描画する
  # 画面ごとに拡大率が異なっても実寸を取得できるよう Per-Monitor DPI を要求し、非対応の Windows ではシステム DPI で代用する
  $aware = $false
  try { $aware = [SapporoWin]::SetProcessDpiAwarenessContext([IntPtr]::new(-4)) } catch { }
  if (-not $aware) { [void][SapporoWin]::SetProcessDPIAware() }

  # 画面の一覧。取得できない場合は主画面のみを対象とし、従来の API で設定する
  $mons = @()
  try {
    foreach ($m in [SapporoWall]::Monitors()) {
      $parts = $m.Split('|', 2); $r = $parts[0].Split(',') | ForEach-Object { [int]$_ }
      $mons += [pscustomobject]@{ L = $r[0]; T = $r[1]; W = $r[2] - $r[0]; H = $r[3] - $r[1]; Id = $parts[1]; Dpi = 96; S = 1.0; VX = 0.0; VY = 0.0; VW = 0.0; VH = 0.0 }
    }
  } catch { Note ('画面の一覧を取得できませんでした（{0}）' -f $_.Exception.Message) }
  $perMonitor = $mons.Count -ge 1
  if (-not $perMonitor) {
    $mons = @([pscustomobject]@{ L = 0; T = 0; W = [SapporoWin]::GetSystemMetrics(0); H = [SapporoWin]::GetSystemMetrics(1); Id = ''; Dpi = 96; S = 1.0; VX = 0.0; VY = 0.0; VW = 0.0; VH = 0.0 })
  } else {
    # 画面の位置は実寸で返るはずだが、DPI の扱いが食い違うと縮小された値が返ることがあるため、仮想画面全体の大きさと比べて補正する
    $vw = [SapporoWin]::GetSystemMetrics(78)
    $uw = ($mons | ForEach-Object { $_.L + $_.W } | Measure-Object -Maximum).Maximum - ($mons | ForEach-Object { $_.L } | Measure-Object -Minimum).Minimum
    if ($vw -gt 0 -and $uw -gt 0 -and [math]::Abs($vw / $uw - 1) -gt 0.02) {
      $k = $vw / $uw
      foreach ($m in $mons) { $m.L = [int][math]::Round($m.L * $k); $m.T = [int][math]::Round($m.T * $k); $m.W = [int][math]::Round($m.W * $k); $m.H = [int][math]::Round($m.H * $k) }
    }
  }
  foreach ($m in $mons) { if ($m.W -lt 320 -or $m.H -lt 240) { $m.W = 1920; $m.H = 1080 } }

  # 地平線と縮尺の基準にする画面。主画面、なければ最も高さのある画面
  $ref = $mons | Where-Object { $_.L -le 0 -and $_.T -le 0 -and $_.L + $_.W -gt 0 -and $_.T + $_.H -gt 0 } | Select-Object -First 1
  if (-not $ref) { $ref = $mons | Sort-Object -Property H -Descending | Select-Object -First 1 }

  # 表示スケールの違う画面が混ざるとき（4K の 150% とフル HD の 100% など）は、DPI の最も高い画面の画素を基準に、
  # 他の画面を DPI の比だけ大きな画面として描いてから縮める。表示スケールは文字がどの画面でも同じくらいの大きさに見えるように
  # 選ばれるので、山の大きさと地平線の高さが継ぎ目で揃う。DPI が取れないときは全画面を同じとみなす
  foreach ($m in $mons) { $m.Dpi = [SapporoWin]::Dpi([int]($m.L + $m.W / 2), [int]($m.T + $m.H / 2)) }
  if (@($mons | Where-Object { $_.Dpi -lt 48 }).Count -gt 0) { foreach ($m in $mons) { $m.Dpi = 96 } }
  $dmax = ($mons | ForEach-Object { $_.Dpi } | Measure-Object -Maximum).Maximum
  foreach ($m in $mons) { $m.S = $dmax / $m.Dpi; $m.VW = $m.W * $m.S; $m.VH = $m.H * $m.S }

  # 描く絵の上での各画面の位置を、基準の画面から隣の画面へ順にたどって決める。画素の並びのずれは隣の画面の画素で測られているので
  # その画面の倍率で直す。倍率の違う隣どうしで上端・下端・中央が揃っていれば、揃え方のほうを保つ
  function Along([double]$a, [double]$len, [double]$s, $p, [string]$ax) {
    $pa = $p.$ax; $pl = $(if ($ax -eq 'T') { $p.H } else { $p.W }); $pv = $(if ($ax -eq 'T') { $p.VY } else { $p.VX }); $pvl = $(if ($ax -eq 'T') { $p.VH } else { $p.VW })
    $vl = $len * $s
    if ($s -ne $p.S) {
      $tol = 0.02 * [math]::Min($len, $pl)
      if ([math]::Abs($a - $pa) -le $tol) { return $pv }
      if ([math]::Abs($a + $len - $pa - $pl) -le $tol) { return $pv + $pvl - $vl }
      if ([math]::Abs($a + $len / 2 - $pa - $pl / 2) -le $tol) { return $pv + ($pvl - $vl) / 2 }
    }
    return $pv + ($a - $pa) * $p.S
  }
  $ref.VX = [double]$ref.L; $ref.VY = [double]$ref.T
  $done = @($ref); $todo = @($mons | Where-Object { $_ -ne $ref })
  while ($todo.Count -gt 0) {
    $bd = [double]::MaxValue; $m = $null; $p = $null
    foreach ($c in $todo) {
      foreach ($q in $done) {
        $gx = [math]::Max(0, [math]::Max($q.L - ($c.L + $c.W), $c.L - ($q.L + $q.W)))
        $gy = [math]::Max(0, [math]::Max($q.T - ($c.T + $c.H), $c.T - ($q.T + $q.H)))
        if ($gx + $gy -lt $bd) { $bd = $gx + $gy; $m = $c; $p = $q }
      }
    }
    if ($m.L -ge $p.L + $p.W - 2) { $m.VX = $p.VX + $p.VW + ($m.L - $p.L - $p.W) * $p.S; $m.VY = Along $m.T $m.H $m.S $p 'T' }
    elseif ($m.L + $m.W -le $p.L + 2) { $m.VX = $p.VX - $m.VW - ($p.L - $m.L - $m.W) * $p.S; $m.VY = Along $m.T $m.H $m.S $p 'T' }
    elseif ($m.T -ge $p.T + $p.H - 2) { $m.VY = $p.VY + $p.VH + ($m.T - $p.T - $p.H) * $p.S; $m.VX = Along $m.L $m.W $m.S $p 'L' }
    elseif ($m.T + $m.H -le $p.T + 2) { $m.VY = $p.VY - $m.VH - ($p.T - $m.T - $m.H) * $p.S; $m.VX = Along $m.L $m.W $m.S $p 'L' }
    else { $m.VX = $p.VX + ($m.L - $p.L) * $p.S; $m.VY = $p.VY + ($m.T - $p.T) * $p.S }
    $done += $m; $todo = @($todo | Where-Object { $_ -ne $m })
  }

  # 全画面を囲む一枚の画像に、各画面を上の位置どおりに置く。地平線は基準の画面の上から6割の位置とし、
  # 他の画面にも同じ高さの線を通すことで、画面の高さや上下位置が異なっても山並みと地平線が継ぎ目でつながる
  $minL = ($mons | ForEach-Object { $_.VX } | Measure-Object -Minimum).Minimum
  $minT = ($mons | ForEach-Object { $_.VY } | Measure-Object -Minimum).Minimum
  $maxR = ($mons | ForEach-Object { $_.VX + $_.VW } | Measure-Object -Maximum).Maximum
  $maxB = ($mons | ForEach-Object { $_.VY + $_.VH } | Measure-Object -Maximum).Maximum
  $w = [int][math]::Round($maxR - $minL); $h = [int][math]::Round($maxB - $minT)
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $ar = [string]::Format($inv, '{0:0.####}', $w / $ref.VH)
  $hz = [string]::Format($inv, '{0:0.####}', ($ref.VY - $minT + 0.6 * $ref.VH) / $h)

  # 天気はここで取得して URL パラメータでページに渡す。ページは読み込み中に描画を終えないとスクリーンショットに間に合わないため、ページ側では取得しない
  $q = 'wall=1&ar=' + $ar + '&hz=' + $hz
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $base = 'https://www.jma.go.jp/bosai/amedas/data/'
    $lt = ([string](Invoke-RestMethod -Uri ($base + 'latest_time.txt') -TimeoutSec 20)).Trim()
    if ($lt -notmatch '^(\d{4})-(\d{2})-(\d{2})T(\d{2})') { throw "アメダスの観測時刻を読み取れませんでした: $lt" }
    $blk = [datetime]::new([int]$Matches[1], [int]$Matches[2], [int]$Matches[3], [int]([math]::Floor([int]$Matches[4] / 3)) * 3, 0, 0)
    # ファイルは3時間ごとに区切られており、雲の量に使う2時間前の日照は一つ前のファイルにあることがあるため、それも読む。
    # 一つ前のファイルが読めなくても、最新のファイルだけで続ける
    $obs = @{}
    foreach ($b in @($blk.AddHours(-3), $blk)) {
      try {
        $js = Invoke-RestMethod -Uri ('{0}point/14163/{1}.json' -f $base, $b.ToString('yyyyMMdd_HH', $inv)) -TimeoutSec 20
        foreach ($pr in $js.PSObject.Properties) { $obs[$pr.Name] = $pr.Value }
      } catch { if ($b -eq $blk) { throw } }
    }
    $key = $obs.Keys | Sort-Object | Select-Object -Last 1
    $last = $obs[$key]
    $kt = [datetime]::ParseExact($key.Substring(0, 12), 'yyyyMMddHHmm', $inv)
    function V([string]$f, $e = $last) {
      if ($null -eq $e) { return '' }
      $v = $e.$f
      if ($null -ne $v -and @($v).Count -ge 1) {
        $x = @($v)[0]
        if ($x -is [ValueType] -and -not ($x -is [bool])) { return [string]::Format($inv, '{0}', $x) }
      }
      return ''
    }
    $label = '{0}/{1} {2}:{3}' -f [int]$key.Substring(4, 2), [int]$key.Substring(6, 2), $key.Substring(8, 2), $key.Substring(10, 2)
    # s・s2・s3 は最新の時刻・1時間前・2時間前の1時間日照。ページが3時間の平均から雲の量を決める
    $ago = { param($n) $obs[$kt.AddHours(-$n).ToString('yyyyMMddHHmm', $inv) + $key.Substring(12)] }
    $pairs = [ordered]@{ lb = $label; ot = $key.Substring(0, 12); t = (V 'temp'); p = (V 'precipitation1h'); s = (V 'sun1h'); s2 = (V 'sun1h' (& $ago 1)); s3 = (V 'sun1h' (& $ago 2))
      w = (V 'wind'); wd = (V 'windDirection'); sn = (V 'snow') }
    foreach ($k in $pairs.Keys) { $q += '&' + $k + '=' + [Uri]::EscapeDataString([string]$pairs[$k]) }
    Note ('天気：アメダス札幌 {0}  気温 {1}℃  降水量 {2}mm/h  日照 {3}時間（1時間前 {4}、2時間前 {5}）  積雪 {6}cm' -f $label, $pairs.t, $pairs.p, $pairs.s, $pairs.s2, $pairs.s3, $pairs.sn)
  } catch {
    Note ('アメダスのデータを取得できなかったため、晴天として描画します（{0}）' -f $_.Exception.Message)
  }

  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe") |
    Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $edge) {
    $ap = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe' -ErrorAction SilentlyContinue
    if ($ap -and $ap.'(default)' -and (Test-Path $ap.'(default)')) { $edge = $ap.'(default)' }
  }
  if (-not $edge) { throw 'Microsoft Edge が見つかりませんでした' }

  $full = Join-Path $here 'render-full.png'
  if (Test-Path $full) { Remove-Item $full -Force }
  $url = ([Uri](Join-Path $here 'sapporo-window.html')).AbsoluteUri + '?' + $q
  # 普段使いの Edge と競合しないよう、専用のプロファイルでヘッドレス起動する
  $prof = Join-Path $here 'edge-profile'
  $argLine = @('--headless', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--force-device-scale-factor=1', "--user-data-dir=`"$prof`"",
    "--window-size=$w,$h", "--screenshot=`"$full`"", "`"$url`"") -join ' '
  $p = Start-Process -FilePath $edge -ArgumentList $argLine -PassThru -WindowStyle Hidden
  try { $p.PriorityClass = 'BelowNormal' } catch { }
  if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch { }; throw 'Edge の描画が2分以内に終わりませんでした' }
  if (-not (Test-Path $full) -or (Get-Item $full).Length -lt 20000) { throw 'Edge で画像を出力できませんでした' }

  # 一枚の画像から画面ごとに切り出す。Edge の出力サイズが要求と異なる場合は、比率で切り出して画面の大きさに合わせる
  $src = [Drawing.Bitmap]::FromFile($full)
  $made = @()
  try {
    if ($src.Width -ne $w -or $src.Height -ne $h) { Note ('要求サイズ {0}×{1} に対し、出力された画像は {2}×{3} でした' -f $w, $h, $src.Width, $src.Height) }
    $sx = $src.Width / $w; $sy = $src.Height / $h
    for ($i = 0; $i -lt $mons.Count; $i++) {
      $m = $mons[$i]
      # 壁紙に設定中のファイルを上書きしないよう、画面ごとに2つのファイルを交互に使う
      $a = Join-Path $here ('wall-{0}-a.png' -f $i); $b = Join-Path $here ('wall-{0}-b.png' -f $i)
      $out = $a
      if ((Test-Path $a) -and (-not (Test-Path $b) -or (Get-Item $a).LastWriteTime -gt (Get-Item $b).LastWriteTime)) { $out = $b }
      $dst = [Drawing.Bitmap]::new([int]$m.W, [int]$m.H)
      $g = [Drawing.Graphics]::FromImage($dst)
      try {
        $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
        $from = [Drawing.RectangleF]::new([single](($m.VX - $minL) * $sx), [single](($m.VY - $minT) * $sy), [single]($m.VW * $sx), [single]($m.VH * $sy))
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
    if (-not [SapporoWin]::SystemParametersInfo(0x0014, 0, $made[0], 0x03)) { throw '壁紙を設定できませんでした' }
  }
  # スパン表示用の旧形式の画像は使わないため削除する
  foreach ($old in 'wall-a.png', 'wall-b.png') { $f = Join-Path $here $old; if (Test-Path $f) { Remove-Item $f -Force -ErrorAction SilentlyContinue } }
  [IO.File]::WriteAllText($stamp, $sig)
  $desc = ($mons | ForEach-Object { '{0}×{1}@({2},{3}) {4}%' -f $_.W, $_.H, $_.L, $_.T, [math]::Round($_.Dpi / 0.96) }) -join '、'
  Note ('壁紙を更新しました（画面 {0} 台：{1}{2}）' -f $mons.Count, $desc, $(if ($perMonitor) { '、画面ごとに設定' } else { '' }))
} catch {
  Note ('エラー：{0}' -f $_.Exception.Message)
  $failed = $true
} finally {
  if (-not $skipped) { $lines | Set-Content -Path $log -Encoding UTF8 }
}
if ($failed) { exit 1 }
