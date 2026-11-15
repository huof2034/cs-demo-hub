Add-Type -AssemblyName System.Drawing
$target = Join-Path $PSScriptRoot '..\resources'
[System.IO.Directory]::CreateDirectory($target) | Out-Null
$images = @()
foreach ($size in @(16,32,48,64,128,256)) {
    $bmp = New-Object System.Drawing.Bitmap $size,$size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $shape = New-Object System.Drawing.Drawing2D.GraphicsPath
    $r = [single]($size*.44); $edge = [single]($size*.02); $far = [single]($size*.98-$r)
    $shape.AddArc($edge,$edge,$r,$r,180,90); $shape.AddArc($far,$edge,$r,$r,270,90)
    $shape.AddArc($far,$far,$r,$r,0,90); $shape.AddArc($edge,$far,$r,$r,90,90); $shape.CloseFigure()
    $background = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#24272B'))
    $accent = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#EBA263'))
    $g.FillPath($background,$shape)
    $pen = New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml('#E9E9E5')),([single]($size*.0625))
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $left = [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ([single]($size*.344)),([single]($size*.25))), (New-Object System.Drawing.PointF ([single]($size*.219)),([single]($size*.25))), (New-Object System.Drawing.PointF ([single]($size*.219)),([single]($size*.75))), (New-Object System.Drawing.PointF ([single]($size*.344)),([single]($size*.75))))
    $right = [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ([single]($size*.656)),([single]($size*.25))), (New-Object System.Drawing.PointF ([single]($size*.781)),([single]($size*.25))), (New-Object System.Drawing.PointF ([single]($size*.781)),([single]($size*.75))), (New-Object System.Drawing.PointF ([single]($size*.656)),([single]($size*.75))))
    $triangle = [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ([single]($size*.422)),([single]($size*.328))), (New-Object System.Drawing.PointF ([single]($size*.672)),([single]($size*.5))), (New-Object System.Drawing.PointF ([single]($size*.422)),([single]($size*.672))))
    $g.DrawLines($pen,$left); $g.DrawLines($pen,$right); $g.FillPolygon($accent,$triangle)
    $stream = New-Object System.IO.MemoryStream
    $bmp.Save($stream,[System.Drawing.Imaging.ImageFormat]::Png)
    $images += ,@($size,$stream.ToArray())
    if ($size -eq 256) { $bmp.Save((Join-Path $target 'icon.png'),[System.Drawing.Imaging.ImageFormat]::Png) }
    $shape.Dispose();$background.Dispose();$accent.Dispose();$pen.Dispose();$g.Dispose();$bmp.Dispose();$stream.Dispose()
}
$file = [System.IO.File]::Create((Join-Path $target 'icon.ico'))
$writer = New-Object System.IO.BinaryWriter $file
$writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]$images.Count)
$offset = 6 + 16 * $images.Count
foreach ($entry in $images) {
    $s = if ($entry[0] -eq 256) { 0 } else { $entry[0] }
    $writer.Write([byte]$s);$writer.Write([byte]$s);$writer.Write([byte]0);$writer.Write([byte]0)
    $writer.Write([uint16]1);$writer.Write([uint16]32);$writer.Write([uint32]$entry[1].Length);$writer.Write([uint32]$offset)
    $offset += $entry[1].Length
}
foreach ($entry in $images) { $writer.Write([byte[]]$entry[1]) }
$writer.Dispose();$file.Dispose()
