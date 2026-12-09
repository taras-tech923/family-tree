# Draws the app icons (a small gold constellation on the night background) with .NET, no extra tools.
# Run from the project folder:  powershell -ExecutionPolicy Bypass -File tools\make-icons.ps1
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot '..\app\icons'
New-Item -ItemType Directory -Force $out | Out-Null

function Draw-Icon([int]$size, [double]$pad, [string]$file) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::FromArgb(11, 15, 30))
  # artwork lives in a 300x200 box (same shape as the splash), centred inside the padding
  $inner = $size * (1 - 2 * $pad)
  $k = $inner / 300.0
  $ox = $size * $pad
  $oy = ($size - 200 * $k) / 2
  function P([double]$x, [double]$y) { New-Object System.Drawing.PointF ([float]($ox + $x * $k)), ([float]($oy + $y * $k)) }
  $gold = [System.Drawing.Color]::FromArgb(242, 184, 102)
  $glow = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(70, 242, 184, 102)), ([float](14 * $k))
  $pen = New-Object System.Drawing.Pen $gold, ([float](6 * $k))
  $glow.StartCap = $glow.EndCap = $pen.StartCap = $pen.EndCap = 'Round'
  $curves = @(
    @((P 110 30), (P 190 30)),
    @((P 150 30), (P 150 70), (P 70 60), (P 70 110)),
    @((P 150 30), (P 150 70), (P 150 70), (P 150 110)),
    @((P 150 30), (P 150 70), (P 230 60), (P 230 110)),
    @((P 70 110), (P 70 150), (P 110 140), (P 110 175)),
    @((P 70 110), (P 70 150), (P 30 140), (P 30 175)),
    @((P 230 110), (P 230 150), (P 190 140), (P 190 175))
  )
  foreach ($pp in @($glow, $pen)) {
    foreach ($c in $curves) {
      if ($c.Count -eq 2) { $g.DrawLine($pp, $c[0], $c[1]) } else { $g.DrawBezier($pp, $c[0], $c[1], $c[2], $c[3]) }
    }
  }
  $fill = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(22, 29, 66))
  $r = 15 * $k
  foreach ($n in @(@(110, 30), @(190, 30), @(70, 110), @(150, 110), @(230, 110), @(110, 175), @(30, 175), @(190, 175))) {
    $c = P $n[0] $n[1]
    $g.FillEllipse($fill, $c.X - $r, $c.Y - $r, 2 * $r, 2 * $r)
    $g.DrawEllipse($pen, $c.X - $r, $c.Y - $r, 2 * $r, 2 * $r)
  }
  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

Draw-Icon 192 0.08 'icon-192.png'
Draw-Icon 512 0.08 'icon-512.png'
Draw-Icon 512 0.2  'maskable-512.png'   # Android crops maskable icons to a circle: keep the art in the middle
Draw-Icon 180 0.1  'apple-touch-icon.png'
Write-Output "icons written to $out"
