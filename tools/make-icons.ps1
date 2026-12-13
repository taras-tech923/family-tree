# Draws the app icons from one SVG and renders the PNGs with the Edge (or Chrome) already on this PC. No extra tools.
# Run from the project folder:  powershell -ExecutionPolicy Bypass -File tools\make-icons.ps1
# Writes to app\icons: icon.svg (round, also the favicon), maskable.svg (full square background),
# icon-192.png, icon-512.png, maskable-icon-512.png, apple-touch-icon.png; and app\favicon.ico (16, 32, 48).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$out = (Resolve-Path (Join-Path $PSScriptRoot '..\app\icons')).Path
$tmp = Join-Path $PSScriptRoot '.render'          # throwaway browser profile, kept on this drive
New-Item -ItemType Directory -Force $tmp | Out-Null

# Art in a 512 box. Everything that matters stays within 150 of the centre; the centre ~66% is a radius of 169,
# so Android's round crop of the maskable icon never touches it.
$stars = '<g fill="#fff1cf"><circle cx="118" cy="128" r="3" opacity=".7"/><circle cx="392" cy="112" r="4" opacity=".9"/>' +
  '<circle cx="402" cy="300" r="2.5" opacity=".6"/><circle cx="116" cy="330" r="3.5" opacity=".8"/>' +
  '<circle cx="196" cy="418" r="2.5" opacity=".6"/><circle cx="332" cy="424" r="3" opacity=".7"/>' +
  '<circle cx="300" cy="92" r="2" opacity=".5"/><circle cx="84" cy="236" r="2" opacity=".5"/>' +
  '<circle cx="428" cy="214" r="2.5" opacity=".6"/></g>'
$tree = '<g stroke="#f2b866" stroke-width="6" stroke-linecap="round">' +
  '<line x1="256" y1="256" x2="167" y2="176"/><line x1="256" y1="256" x2="345" y2="176"/><line x1="256" y1="256" x2="256" y2="381"/></g>' +
  '<g fill="#f2b866"><circle cx="167" cy="176" r="24"/><circle cx="345" cy="176" r="24"/><circle cx="256" cy="381" r="24"/></g>' +
  '<circle cx="256" cy="256" r="46" fill="#f2b866" stroke="#fff1cf" stroke-width="5"/>'
function Svg([string]$bg) { '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">' + $bg + $stars + $tree + '</svg>' }
[IO.File]::WriteAllText((Join-Path $out 'icon.svg'), (Svg '<circle cx="256" cy="256" r="256" fill="#0b1020"/>'))
[IO.File]::WriteAllText((Join-Path $out 'maskable.svg'), (Svg '<rect width="512" height="512" fill="#0b1020"/>'))

$browser = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Edge or Chrome not found: open the SVGs in any editor (e.g. Inkscape) and export the PNGs.' }

function Render([string]$svg, [int]$size, [string]$file) {
  $png = Join-Path $out $file
  if (Test-Path $png) { Remove-Item $png }
  $url = 'file:///' + ((Join-Path $out $svg) -replace '\\', '/')
  $p = Start-Process -FilePath $browser -PassThru -Wait -WindowStyle Hidden -ArgumentList @('--headless', '--disable-gpu',
    '--hide-scrollbars', "--user-data-dir=`"$tmp`"", '--default-background-color=00000000', "--window-size=$size,$size",
    "--screenshot=`"$png`"", $url)
  $img = [Drawing.Image]::FromFile($png); $w = $img.Width; $h = $img.Height; $img.Dispose()
  if ($w -ne $size -or $h -ne $size) { throw "$file came out ${w}x$h, expected ${size}x$size" }
}
# headless browsers will not make a window narrower than ~500px, so render at 512 and scale the small ones down
function Shrink([string]$src, [int]$size, [string]$file) {
  $img = [Drawing.Image]::FromFile((Join-Path $out $src))
  $bmp = New-Object Drawing.Bitmap $size, $size
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.CompositingQuality = 'HighQuality'
  $ia = New-Object Drawing.Imaging.ImageAttributes; $ia.SetWrapMode('TileFlipXY')   # no see-through rim at the edges
  $g.DrawImage($img, (New-Object Drawing.Rectangle 0, 0, $size, $size), 0, 0, $img.Width, $img.Height, 'Pixel', $ia)
  $bmp.Save((Join-Path $out $file), [Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $img.Dispose()
}
Render 'icon.svg' 512 'icon-512.png'
Render 'maskable.svg' 512 'maskable-icon-512.png'
Shrink 'icon-512.png' 192 'icon-192.png'
Shrink 'maskable-icon-512.png' 180 'apple-touch-icon.png'   # iOS fills transparent corners with black, so it gets the full background
foreach ($s in 16, 32, 48) { Shrink 'icon-512.png' $s "fav-$s.png" }

# favicon.ico: an ICO file may simply hold PNGs: a header, one 16-byte entry per size, then the PNG bytes
$sizes = 16, 32, 48
$pngs = $sizes | ForEach-Object { , [IO.File]::ReadAllBytes((Join-Path $out "fav-$_.png")) }
$ms = New-Object IO.MemoryStream; $bw = New-Object IO.BinaryWriter $ms
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]3)
$offset = 6 + 16 * 3
for ($i = 0; $i -lt 3; $i++) {
  $bw.Write([byte]$sizes[$i]); $bw.Write([byte]$sizes[$i]); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
[IO.File]::WriteAllBytes((Join-Path (Split-Path $out) 'favicon.ico'), $ms.ToArray())
$sizes | ForEach-Object { Remove-Item (Join-Path $out "fav-$_.png") }
Remove-Item -Recurse -Force $tmp
Write-Output "icons written to $out"
