# Run on Windows x64 after npm run build. No interactive desktop required.
$ErrorActionPreference = 'Stop'
$dist = Join-Path $PSScriptRoot '../../dist'
if (!(Test-Path (Join-Path $dist 'index.html'))) { throw 'Build dist first.' }
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('il-' + [Guid]::NewGuid()))
$exe = Join-Path $work.FullName 'InteractiveLab.exe'
$log = Join-Path $work.FullName 'stdout.log'
$launcher = $null
Push-Location $PSScriptRoot
try {
    go test ./...
    if ($LASTEXITCODE -ne 0) { throw 'Offline unit tests failed.' }
    go build -trimpath -buildvcs=false -ldflags='-s -w' -o $exe .
    if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed.' }
    Copy-Item $dist (Join-Path $work.FullName 'www') -Recurse
    $launcher = Start-Process $exe -ArgumentList '--no-browser' -PassThru -RedirectStandardOutput $log
    $base = $null
    for ($i=0; $i -lt 100; $i++) {
        Start-Sleep -Milliseconds 100
        if ($launcher.HasExited) { throw 'Launcher exited early.' }
        if ((Get-Content $log -Raw) -match '(http://127\.0\.0\.1:\d+)/\?lab=studio&bench=1') {
            $base = $Matches[1]
            break
        }
    }
    if (!$base) { throw 'Missing loopback URL.' }
    foreach ($route in @('/', '/?lab=studio&bench=1')) {
        $page = Invoke-WebRequest "$base$route" -TimeoutSec 10
        if ($page.StatusCode -ne 200 -or $page.Content -notmatch 'webgl-canvas') { throw "Invalid HTML on $route" }
    }
    # PDH requires two samples. Runners with no 3D counter must report null.
    Start-Sleep -Seconds 3
    $gpu = Invoke-RestMethod "$base/__il/gpu" -TimeoutSec 10
    if ($gpu.source -notlike 'Windows PDH*' -or $gpu.PSObject.Properties.Name -notcontains 'busyPct') {
        throw 'Invalid GPU response.'
    }
    if ($null -ne $gpu.busyPct -and ($gpu.busyPct -is [string] -or $gpu.busyPct -lt 0 -or $gpu.busyPct -gt 100)) {
        throw 'Invalid GPU percentage.'
    }
    $gpu | ConvertTo-Json -Compress
    Write-Host 'Offline Windows smoke test passed.'
} finally {
    Pop-Location
    if ($launcher -and !$launcher.HasExited) {
        $launcher.Kill()
        $launcher.WaitForExit()
    }
    Remove-Item -LiteralPath $work.FullName -Recurse -Force
}
