param(
  [string]$RawDir,
  [Parameter(Mandatory = $true)][string]$OutDir
)

Add-Type -AssemblyName System.Drawing

if (-not $RawDir) {
  $work = if ($env:NOOKSUITE_SHOTS_DIR) { $env:NOOKSUITE_SHOTS_DIR } else { Join-Path $env:TEMP 'nooksuite-shots' }
  $RawDir = Join-Path $work 'raw'
}
New-Item -ItemType Directory -Force $OutDir | Out-Null

$map = @(
  @{ Src = 'bin-panel.png';  Name = 'nookbin-library.png' },
  @{ Src = 'bin-sent.png';   Name = 'nookbin-upload.png' },
  @{ Src = 'edit-read.png';  Name = 'nookedit-read.png' },
  @{ Src = 'edit-detail.png'; Name = 'nookedit-edit.png' },
  @{ Src = 'edit-pages.png'; Name = 'nookedit-pages.png' },
  @{ Src = 'edit-forms.png'; Name = 'nookedit-forms.png' },
  @{ Src = 'edit-redact.png'; Name = 'nookedit-redact.png' },
  @{ Src = 'edit-security.png'; Name = 'nookedit-security.png' },
  @{ Src = 'edit-metadata.png'; Name = 'nookedit-metadata.png' },
  @{ Src = 'edit-certificate.png'; Name = 'nookedit-certificate.png' }
)

$targetW = 1600
$targetH = 1000

foreach ($item in $map) {
  $srcPath = Join-Path $RawDir $item.Src
  $dstPath = Join-Path $OutDir $item.Name
  $src = [System.Drawing.Image]::FromFile($srcPath)
  $bmp = [System.Drawing.Bitmap]::new($targetW, $targetH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $bmp.SetResolution(96, 96)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $srcRect = [System.Drawing.Rectangle]::new(0, 0, $targetW, $targetH)
  $g.DrawImage($src, $srcRect, 0, 0, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $bmp.Save($dstPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $src.Dispose()
  $info = Get-Item $dstPath
  Write-Output "$($item.Name) $($info.Length) bytes"
}
