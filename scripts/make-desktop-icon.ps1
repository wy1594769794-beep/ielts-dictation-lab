Add-Type -AssemblyName System.Drawing
$size = 256
$bitmap = New-Object System.Drawing.Bitmap($size, $size)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.Clear([System.Drawing.Color]::Transparent)

$background = New-Object System.Drawing.Drawing2D.GraphicsPath
$background.AddArc(0, 0, 80, 80, 180, 90)
$background.AddArc(176, 0, 80, 80, 270, 90)
$background.AddArc(176, 176, 80, 80, 0, 90)
$background.AddArc(0, 176, 80, 80, 90, 90)
$background.CloseFigure()
$green = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(23, 63, 53))
$graphics.FillPath($green, $background)

$gold = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(245, 199, 116))
$cream = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(246, 249, 239))
$graphics.FillEllipse($gold, 48, 94, 42, 68)
$graphics.FillRectangle($gold, 57, 143, 24, 30)
$graphics.FillEllipse($gold, 50, 158, 39, 16)
$graphics.FillRectangle($gold, 68, 174, 3, 19)
$graphics.FillRectangle($gold, 53, 190, 34, 5)

$arcPen = New-Object System.Drawing.Pen($cream, 10)
$arcPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$arcPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$graphics.DrawArc($arcPen, 79, 77, 58, 94, -62, 124)
$graphics.DrawArc($arcPen, 84, 57, 96, 136, -56, 112)

$card = New-Object System.Drawing.Drawing2D.GraphicsPath
$card.AddArc(128, 71, 22, 22, 180, 90)
$card.AddArc(191, 71, 22, 22, 270, 90)
$card.AddArc(191, 176, 22, 22, 0, 90)
$card.AddArc(128, 176, 22, 22, 90, 90)
$card.CloseFigure()
$graphics.FillPath($cream, $card)
$line = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(23, 63, 53), 8)
$line.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$line.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$graphics.DrawLine($line, 153, 110, 190, 110)
$graphics.DrawLine($line, 153, 136, 187, 136)
$graphics.DrawLine($line, 153, 162, 179, 162)

$pngPath = Join-Path $PSScriptRoot '..\desktop-launcher\icon.png'
$icoPath = Join-Path $PSScriptRoot '..\desktop-launcher\icon.ico'
$bitmap.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose(); $bitmap.Dispose()
$png = [System.IO.File]::ReadAllBytes((Resolve-Path $pngPath))
$stream = [System.IO.File]::Create($icoPath)
$writer = New-Object System.IO.BinaryWriter($stream)
$writer.Write([UInt16]0); $writer.Write([UInt16]1); $writer.Write([UInt16]1)
$writer.Write([Byte]0); $writer.Write([Byte]0); $writer.Write([Byte]0); $writer.Write([Byte]0)
$writer.Write([UInt16]1); $writer.Write([UInt16]32)
$writer.Write([UInt32]$png.Length); $writer.Write([UInt32]22)
$writer.Write($png)
$writer.Dispose()
