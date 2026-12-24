# Quản lý instance omp-web trên Windows (tương đương bin/omp-web trên Unix).
#   omp-web                 start instance mặc định rồi mở browser
#   omp-web start [--port N] [--cwd DIR] [--no-open]
#   omp-web new             instance mới ở port trống kế tiếp
#   omp-web open [PORT]
#   omp-web status
#   omp-web stop [PORT|all]
#   omp-web restart [PORT]
#   omp-web logs [PORT]
$ErrorActionPreference = "Stop"
$LocalBase = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } elseif ($env:XDG_STATE_HOME) { $env:XDG_STATE_HOME } else { Join-Path $HOME ".local/share" }
$StateDir = if ($env:OMP_WEB_STATE_DIR) { $env:OMP_WEB_STATE_DIR } else { Join-Path $LocalBase "omp-web" }
$env:OMP_WEB_STATE_DIR = $StateDir
$DefaultPort = if ($env:OMP_WEB_PORT) { [int]$env:OMP_WEB_PORT } else { 8787 }
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

function Find-Bin {
    if ($env:OMP_WEB_BIN -and (Test-Path $env:OMP_WEB_BIN)) { return $env:OMP_WEB_BIN }
    $here = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
    $installDir = if ($env:OMP_INSTALL_DIR) {
        $env:OMP_INSTALL_DIR
    } elseif ($env:LOCALAPPDATA) {
        Join-Path $env:LOCALAPPDATA "omp"
    } else {
        Join-Path $HOME ".local/bin"
    }
    $repoRoot = Split-Path -Parent $here
    $exe = if ($IsWindows -or $env:OS -eq "Windows_NT") { "omp-web-server.exe" } else { "omp-web-server" }
    $sourceName = if ($exe.EndsWith(".exe")) { "omp-web.exe" } else { "omp-web" }
    $candidates = @()
    foreach ($dir in @($here, $installDir)) {
        $pointer = Join-Path $dir "omp-web-server.path"
        if (Test-Path $pointer) {
            $name = (Get-Content $pointer -Raw).Trim()
            if ($name) { $candidates += (Join-Path $dir $name) }
        }
        $candidates += (Join-Path $dir $exe)
    }
    $candidates += (Join-Path $repoRoot "apps/omp-web/target/release/$sourceName")
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    throw "Không thấy $exe. Chạy install.ps1/install.sh hoặc đặt OMP_WEB_BIN."
}

function State-File([int]$Port) { Join-Path $StateDir "$Port.state" }
function Log-File([int]$Port) { Join-Path $StateDir "$Port.log" }
function Err-Log-File([int]$Port) { Join-Path $StateDir "$Port.err.log" }

function Read-State([int]$Port) {
    $f = State-File $Port
    if (-not (Test-Path $f)) { return $null }
    $h = @{}
    foreach ($line in Get-Content $f) {
        if ($line -match "^([^=]+)=(.*)$") { $h[$Matches[1]] = $Matches[2] }
    }
    if (-not $h["pid"] -or -not $h["url"]) { return $null }
    $h["port"] = $Port
    return $h
}

function Test-Alive($State) {
    if (-not $State -or -not $State["pid"]) { return $false }
    return [bool](Get-Process -Id ([int]$State["pid"]) -ErrorAction SilentlyContinue)
}

function Open-Url([string]$Url) {
    try { Start-Process $Url | Out-Null } catch { Write-Host $Url }
}

function Test-PortFree([int]$Port) {
    if (Test-Path (State-File $Port)) { return $false }
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
        $listener.Stop()
        return $true
    } catch {
        return $false
    }
}

function Wait-Url([int]$Port) {
    $log = Log-File $Port
    for ($i = 0; $i -lt 80; $i++) {
        if (Test-Path $log) {
            $m = Select-String -Path $log -Pattern "OMP_WEB_URL=(http://\S+)" -AllMatches | Select-Object -Last 1
            if ($m) { return $m.Matches[0].Groups[1].Value }
        }
        Start-Sleep -Milliseconds 100
    }
    return $null
}

function Start-Instance([int]$Port, [string]$Cwd, [bool]$DoOpen) {
    $existing = Read-State $Port
    if ($existing) {
        if (Test-Alive $existing) {
            if ($DoOpen) { Open-Url $existing["url"] } else { Write-Host $existing["url"] }
            return
        }
        Remove-Item -Force (State-File $Port) -ErrorAction SilentlyContinue
    }
    if (-not (Test-PortFree $Port)) {
        throw "Port $Port đang được dùng bởi process khác. Dùng: omp-web new"
    }
    $bin = Find-Bin
    if (-not $Cwd -or -not (Test-Path $Cwd)) { $Cwd = $HOME }
    $log = Log-File $Port
    $err = Err-Log-File $Port
    Remove-Item -Force $log, $err -ErrorAction SilentlyContinue
    $quotedCwd = '"' + ($Cwd -replace '"', '\"') + '"'
    $serverArgs = @("--port", "$Port", "--no-open", "--cwd", $quotedCwd)
    $p = Start-Process -FilePath $bin -ArgumentList $serverArgs -WorkingDirectory $Cwd -RedirectStandardOutput $log -RedirectStandardError $err -WindowStyle Hidden -PassThru
    $url = Wait-Url $Port
    if (-not $url) {
        try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
        throw "omp-web không khởi động được; xem log: $log"
    }
    @(
        "pid=$($p.Id)",
        "port=$Port",
        "url=$url",
        "cwd=$Cwd",
        "started=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
    ) | Set-Content -Path (State-File $Port) -Encoding ASCII
    Write-Host "started omp-web on port $Port (pid $($p.Id))"
    if ($DoOpen) { Open-Url $url } else { Write-Host $url }
}

function Stop-Instance([int]$Port) {
    $s = Read-State $Port
    if (-not $s) { throw "Không có state cho omp-web port $Port." }
    if (Test-Alive $s) {
        if (Get-Command taskkill -ErrorAction SilentlyContinue) {
            & taskkill /PID $s["pid"] /T /F 2>$null | Out-Null
        } else {
            Stop-Process -Id ([int]$s["pid"]) -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Milliseconds 300
        Write-Host "stopped omp-web on port $Port (pid $($s["pid"]))"
    }
    Remove-Item -Force (State-File $Port) -ErrorAction SilentlyContinue
}

function Next-Port {
    $p = $DefaultPort
    while (-not (Test-PortFree $p)) { $p++ }
    return $p
}

$cmd = if ($args.Count -gt 0) { $args[0] } else { "" }
$rest = if ($args.Count -gt 1) { @($args[1..($args.Count - 1)]) } else { @() }
switch ($cmd) {
    "" { Start-Instance $DefaultPort (Get-Location).Path $true }
    "start" {
        $port = $DefaultPort; $cwd = if ($env:OMP_WEB_CWD) { $env:OMP_WEB_CWD } else { (Get-Location).Path }; $open = $true
        for ($i = 0; $i -lt $rest.Count; $i++) {
            switch ($rest[$i]) {
                "--port" { $port = [int]$rest[++$i] }
                "--cwd" { $cwd = $rest[++$i] }
                "--no-open" { $open = $false }
                default { throw "Tham số không hợp lệ: $($rest[$i])" }
            }
        }
        Start-Instance $port $cwd $open
    }
    "new" { Start-Instance (Next-Port) (Get-Location).Path $true }
    "open" {
        $port = if ($rest.Count -gt 0) { [int]$rest[0] } else { $DefaultPort }
        $s = Read-State $port
        if (-not $s) { throw "Không thấy omp-web port $port." }
        Open-Url $s["url"]
    }
    "status" {
        $any = $false
        Write-Host ("{0,-6} {1,-7} {2}" -f "PORT", "PID", "FOLDER / URL")
        foreach ($f in Get-ChildItem -Path $StateDir -Filter "*.state" -ErrorAction SilentlyContinue) {
            $port = [int]($f.BaseName)
            $s = Read-State $port
            if ($s -and (Test-Alive $s)) {
                Write-Host ("{0,-6} {1,-7} {2} {3}" -f $port, $s["pid"], $s["cwd"], $s["url"])
                $any = $true
            } else {
                Remove-Item -Force $f.FullName -ErrorAction SilentlyContinue
            }
        }
        if (-not $any) { Write-Host "Không có omp-web instance nào đang chạy." }
    }
    "stop" {
        $target = if ($rest.Count -gt 0) { $rest[0] } else { "$DefaultPort" }
        if ($target -eq "all") {
            foreach ($f in Get-ChildItem -Path $StateDir -Filter "*.state" -ErrorAction SilentlyContinue) {
                try { Stop-Instance ([int]$f.BaseName) } catch {}
            }
        } else {
            Stop-Instance ([int]$target)
        }
    }
    "restart" {
        $port = if ($rest.Count -gt 0) { [int]$rest[0] } else { $DefaultPort }
        $s = Read-State $port
        $cwd = if ($s -and $s["cwd"]) { $s["cwd"] } else { (Get-Location).Path }
        if ($s) { try { Stop-Instance $port } catch {} }
        Start-Instance $port $cwd $false
    }
    "logs" {
        $port = if ($rest.Count -gt 0) { [int]$rest[0] } else { $DefaultPort }
        $log = Log-File $port
        if (-not (Test-Path $log)) { throw "Chưa có log cho port $port." }
        Get-Content $log -Tail 100
    }
    "help" {
        Write-Host "Usage: omp-web [start|new|open|status|stop|restart|logs|help]"
    }
    default { throw "Lệnh không hợp lệ: $cmd. Dùng: omp-web help" }
}
