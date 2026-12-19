Add-Type -AssemblyName System.Drawing

$work = if ($env:NOOKSUITE_SHOTS_DIR) { $env:NOOKSUITE_SHOTS_DIR } else { Join-Path $env:TEMP 'nooksuite-shots' }
New-Item -ItemType Directory -Force $work | Out-Null
$path = Join-Path $work 'Brand-Notes.png'
$w = 1200
$h = 760
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.TextRenderingHint = 'ClearTypeGridFit'

function Color([string]$hex) {
  return [System.Drawing.ColorTranslator]::FromHtml($hex)
}

$bg = Color '#14181A'
$g.Clear($bg)

$titleFont = New-Object System.Drawing.Font('Segoe UI', 30, [System.Drawing.FontStyle]::Bold)
$subFont = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Regular)
$labelFont = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
$valueFont = New-Object System.Drawing.Font('Segoe UI', 10, [System.Drawing.FontStyle]::Regular)
$headingBrush = New-Object System.Drawing.SolidBrush (Color '#F3F0E8')
$mutedBrush = New-Object System.Drawing.SolidBrush (Color '#9AA3A0')

$g.DrawString('Harbor & Pine', $titleFont, $headingBrush, 56, 44)
$g.DrawString('Brand notes  /  Spring menu refresh  /  Phase one', $subFont, $mutedBrush, 58, 104)

$g.FillRectangle((New-Object System.Drawing.SolidBrush (Color '#2A3134')), 56, 142, 1088, 1)

$swatches = @(
  @{ Name = 'Harbor Ink';     Hex = '#0E2A2A'; Role = 'Primary text, header band' },
  @{ Name = 'Pine';           Hex = '#1F5F52'; Role = 'Accent, links, active states' },
  @{ Name = 'Spring Sand';    Hex = '#D9B77A'; Role = 'Warm highlight, rules' },
  @{ Name = 'Paper';          Hex = '#FAF8F2'; Role = 'Page background' },
  @{ Name = 'Roast';          Hex = '#6B4A3A'; Role = 'Secondary accent, imagery' }
)

$x = 56
$y = 176
$cardW = 196
$gap = 22
foreach ($s in $swatches) {
  $brush = New-Object System.Drawing.SolidBrush (Color $s.Hex)
  $g.FillRectangle($brush, $x, $y, $cardW, 150)
  $border = New-Object System.Drawing.Pen (Color '#3A4245'), 1
  $g.DrawRectangle($border, $x, $y, $cardW, 150)
  $g.DrawString($s.Name, $labelFont, $headingBrush, $x, $y + 164)
  $g.DrawString($s.Hex.ToUpper(), $subFont, $mutedBrush, $x, $y + 184)
  $g.DrawString($s.Role, $subFont, $mutedBrush, $x, $y + 204)
  $x += $cardW + $gap
}

$g.FillRectangle((New-Object System.Drawing.SolidBrush (Color '#2A3134')), 56, 420, 1088, 1)

$g.DrawString('Type & tone', $labelFont, $headingBrush, 56, 444)
$notes = @(
  'Headings: friendly serif, generous spacing. Body: humanist sans.',
  'Voice: calm, specific, unhurried. Short sentences. No hype.',
  'Photography: daylight, hands at work, real cups, natural texture.',
  'Avoid: stock coffee cliches, loud gradients, urgency banners.'
)
$ny = 474
foreach ($n in $notes) {
  $g.DrawString($n, $subFont, $mutedBrush, 58, $ny)
  $ny += 28
}

$g.DrawString('Do', $labelFont, $headingBrush, 56, 614)
$g.DrawString('Lead with the menu', $subFont, $mutedBrush, 110, 614)
$g.DrawString('Don''t', $labelFont, $headingBrush, 360, 614)
$g.DrawString('Hide the address below the fold', $subFont, $mutedBrush, 424, 614)

$g.Dispose()
$bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output $path
