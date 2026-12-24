param($Root=(Join-Path $PSScriptRoot 'docs'),$Port=8127,[switch]$Quiet)
# Small local web server for looking at the map. It only answers this computer.
$l=New-Object Net.HttpListener; $l.Prefixes.Add("http://localhost:$Port/"); $l.Start()
"Your map is open at http://localhost:$Port/ - close this window to stop."
if(-not $Quiet){ Start-Process "http://localhost:$Port/" }
$t=@{'.html'='text/html; charset=utf-8';'.js'='text/javascript; charset=utf-8';'.css'='text/css; charset=utf-8';'.json'='application/json';'.jpg'='image/jpeg';'.pmtiles'='application/octet-stream'}
$full=[IO.Path]::GetFullPath($Root)+'\'
while($true){ $c=$l.GetContext(); $r=$c.Response
 try{ $n=[Uri]::UnescapeDataString($c.Request.Url.AbsolutePath).TrimStart('/'); if(-not $n){$n='index.html'}
  $f=[IO.Path]::GetFullPath((Join-Path $full $n))
  if($f.StartsWith($full) -and (Test-Path -LiteralPath $f -PathType Leaf)){
   $s=[IO.File]::OpenRead($f)
   try{ $from=0; $to=$s.Length-1; $r.ContentType=$t[[IO.Path]::GetExtension($f)]; $r.Headers.Add('Accept-Ranges','bytes'); $r.Headers.Add('Cache-Control','no-cache')
    if($c.Request.Headers['Range'] -match '^bytes=(\d+)-(\d*)$'){ $from=[long]$Matches[1]; if($Matches[2]){$to=[Math]::Min([long]$Matches[2],$to)}; $r.StatusCode=206; $r.Headers.Add('Content-Range',"bytes $from-$to/$($s.Length)") }
    $len=$to-$from+1; $r.ContentLength64=$len; [void]$s.Seek($from,'Begin'); $b=New-Object byte[] 65536
    while($len -gt 0){ $k=$s.Read($b,0,[Math]::Min($b.Length,$len)); if($k -le 0){break}; $r.OutputStream.Write($b,0,$k); $len-=$k } } finally{ $s.Close() }
  } else { $r.StatusCode=404 } }catch{}
 try{$r.Close()}catch{} }
