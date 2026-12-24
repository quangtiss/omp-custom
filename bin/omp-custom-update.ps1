# Update all of omp-custom on Windows in one command: install.ps1 (config,
# extensions, skills, omp-web) then update the omp engine with `omp update`.
$ErrorActionPreference = "Stop"
$RepoSlug = "quangtiss/omp-custom"
$Raw = "https://raw.githubusercontent.com/$RepoSlug/main"
$InstallScriptUrl = if ($env:OMP_CUSTOM_INSTALL_PS1_URL) { $env:OMP_CUSTOM_INSTALL_PS1_URL } else { "$Raw/install.ps1" }
$VersionUrl = if ($env:OMP_CUSTOM_VERSION_URL) { $env:OMP_CUSTOM_VERSION_URL } else { "$Raw/VERSION" }
$AgentDir = if ($env:OMP_AGENT_DIR) { $env:OMP_AGENT_DIR }
             elseif ($env:PI_CODING_AGENT_DIR) { $env:PI_CODING_AGENT_DIR }
             else { Join-Path $HOME ".omp/agent" }
$Stamp = Join-Path $AgentDir ".omp-custom.json"
$Check = $false
$Quiet = $false
$NoRestart = $false
$Help = $false

foreach ($arg in $args) {
    switch ($arg) {
        "--check" { $Check = $true }
        "--quiet" { $Quiet = $true }
        "-q" { $Quiet = $true }
        "--no-restart" { $NoRestart = $true }
        "-h" { $Help = $true }
        "--help" { $Help = $true }
        "" { }
        "all" { }
        "custom" { }
        "web" { }
        "engine" { }
        default {
            [Console]::Error.WriteLine("Invalid argument: $arg")
            [Console]::Error.WriteLine("Usage: omp-custom-update.ps1 [--check|--quiet|--no-restart]")
            exit 2
        }
    }
}

function Write-Say([string]$Message) {
    if (-not $Quiet) { Write-Host $Message }
}

function Get-InstalledVersion {
    if (-not (Test-Path $Stamp)) { return "" }
    try {
        return ([string](Get-Content $Stamp -Raw | ConvertFrom-Json).version)
    } catch {
        return ""
    }
}

function Test-Newer([string]$A, [string]$B) {
    function Version-Parts([string]$V) {
        $parts = @()
        foreach ($piece in (($V -replace "^v", "") -split "[.+-]")) {
            if ($parts.Count -ge 3) { break }
            $digits = ($piece -replace "[^0-9].*$", "")
            if ($digits) { $parts += [int]$digits } else { $parts += 0 }
        }
        while ($parts.Count -lt 3) { $parts += 0 }
        return ,$parts
    }
    $pa = Version-Parts $A
    $pb = Version-Parts $B
    for ($i = 0; $i -lt 3; $i++) {
        if ($pa[$i] -gt $pb[$i]) { return $true }
        if ($pa[$i] -lt $pb[$i]) { return $false }
    }
    return $false
}

function Get-WebBinary {
    if ($env:OMP_WEB_BIN -and (Test-Path $env:OMP_WEB_BIN)) { return $env:OMP_WEB_BIN }
    $installDir = if ($env:OMP_INSTALL_DIR) { $env:OMP_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "omp" }
    $pointer = Join-Path $installDir "omp-web-server.path"
    if (Test-Path $pointer) {
        $name = (Get-Content $pointer -Raw).Trim()
        $candidate = if ($name) { Join-Path $installDir $name } else { Join-Path $installDir "omp-web-server.exe" }
        if (Test-Path $candidate) { return $candidate }
    }
    $candidate = Join-Path $installDir "omp-web-server.exe"
    if (Test-Path $candidate) { return $candidate }
    return ""
}

if ($Help) {
    $helpText = @"
Usage: omp-custom-update [--check|--quiet|--no-restart]

  (no args)       update omp engine, omp-custom and omp-web in one command
  --check         compare installed version with main
  --quiet         errors only
  --no-restart    do not restart omp-web (the web bridge restarts itself)
"@
    Write-Host $helpText
    exit 0
}

if ($Check) {
    $status = 0
    $current = Get-InstalledVersion
    try {
        $latest = ([string](Invoke-RestMethod -UseBasicParsing $VersionUrl)).Trim()
    } catch {
        $latest = ""
    }
    if ($latest) {
        if (-not $current) { Write-Host "custom: no install stamp; latest on main: $latest"; $status = 10 }
        elseif (Test-Newer $latest $current) { Write-Host "custom: update available $latest (installed $current)"; $status = 10 }
        else { Write-Host "custom: up to date ($current)" }
    } else {
        Write-Host "custom: check failed (offline?)"
    }
    if (Get-WebBinary) { Write-Host "web: installed" }
    else { Write-Host "web: omp-web-server.exe not installed"; $status = 10 }
    try {
        $engine = (& omp --version 2>$null | Select-Object -First 1) -replace "^omp/", ""
        Write-Host "engine: omp $engine (check updates: omp update --check)"
    } catch {
        Write-Host "engine: not installed"
    }
    exit $status
}

$env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine")
try {
    Write-Say "Updating omp-custom + omp-web..."
    $installText = (Invoke-WebRequest -UseBasicParsing $InstallScriptUrl).Content
    if ($installText -is [byte[]]) { $installText = [Text.Encoding]::UTF8.GetString($installText) }
    Invoke-Expression $installText

    Write-Say "Updating omp engine..."
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + $env:Path
    if (-not (Get-Command omp -ErrorAction SilentlyContinue)) {
        throw "omp command not found after install."
    }
    if ($Quiet) { & omp update | Out-Null } else { & omp update }
    if ($LASTEXITCODE -ne 0) { throw "omp update failed (exit $LASTEXITCODE)." }

    if (-not $NoRestart) {
        $webManager = Join-Path $PSScriptRoot "omp-web.ps1"
        if (Test-Path $webManager) {
            $stateDir = if ($env:OMP_WEB_STATE_DIR) { $env:OMP_WEB_STATE_DIR } else { Join-Path $env:LOCALAPPDATA "omp-web" }
            $busySkipped = 0
            foreach ($state in @(Get-ChildItem -Path $stateDir -Filter "*.state" -ErrorAction SilentlyContinue)) {
                $port = [int]$state.BaseName
                $busyFile = Join-Path $stateDir "$port.busy"
                if (Test-Path $busyFile) {
                    $owner = (Get-Content $busyFile -Raw -ErrorAction SilentlyContinue)
                    if ($owner -and (Get-Process -Id ([int]$owner.Trim()) -ErrorAction SilentlyContinue)) {
                        $busySkipped++
                        continue
                    }
                    Remove-Item -Force $busyFile -ErrorAction SilentlyContinue
                }
                Write-Say "Restarting omp-web on port $port..."
                try { & powershell -NoProfile -ExecutionPolicy Bypass -File $webManager restart $port | Out-Null } catch { Write-Warning "Could not restart omp-web port ${port}: $_" }
            }
            if ($busySkipped -gt 0) {
                [Console]::Error.WriteLine("$busySkipped omp session(s) still running; skipped restart to keep them alive. Run 'omp-web restart' when done.")
            }
        }
    }
    Write-Say "Updated omp engine, omp-custom and omp-web."
} catch {
    [Console]::Error.WriteLine("Update failed: $_")
    exit 1
}
