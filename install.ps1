# Install omp-custom on Windows in one command: installs omp when missing, copies
# the config/extensions/skills and installs the prebuilt omp-web server + wrappers.
# Run from a checkout:  powershell -ExecutionPolicy Bypass -File .\install.ps1
# Or pipe:              irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.ps1 | iex
$ErrorActionPreference = "Stop"
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

function Write-UpdateProgress {
    param([int]$Pct, [string]$Key, [string]$Detail = "")
    if ($env:OMP_UPDATE_PROGRESS -eq "1") {
        [Console]::Error.WriteLine("OMP_PROGRESS`t$Pct`t$Key`t$Detail")
    }
}

$RepoSlug = "quangtiss/omp-custom"
$Ref = "main"
$InstallDir = if ($env:OMP_INSTALL_DIR) { $env:OMP_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "omp" }
$Version = "unknown"
$WebAsset = "omp-web-windows-x64.exe"

$AgentDir = if ($env:OMP_AGENT_DIR) { $env:OMP_AGENT_DIR }
            elseif ($env:PI_CODING_AGENT_DIR) { $env:PI_CODING_AGENT_DIR }
            else { Join-Path $HOME ".omp/agent" }

$DownloadedDir = $null
function Get-RepoDir {
    if ($env:OMP_CUSTOM_DIR -and (Test-Path (Join-Path $env:OMP_CUSTOM_DIR "config/config.yml"))) {
        return $env:OMP_CUSTOM_DIR
    }
    if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "config/config.yml"))) {
        return $PSScriptRoot
    }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("omp-custom-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $zip = Join-Path $tmp "repo.zip"
    Write-UpdateProgress 8 "prepare" "omp-custom ($Ref)"
    Write-Host "Downloading omp-custom ($Ref)..."
    $zipSource = if ($env:OMP_CUSTOM_ZIP_PATH) { $env:OMP_CUSTOM_ZIP_PATH } else { "https://codeload.github.com/$RepoSlug/zip/refs/heads/$Ref" }
    if ($zipSource -and (Test-Path $zipSource)) {
        Copy-Item -Force $zipSource $zip
    } else {
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 90 $zipSource -OutFile $zip
    }
    # Avoid Expand-Archive -Force: Windows PowerShell 5.1 calls a 3-argument
    # ZipFile.ExtractToDirectory overload that is missing before .NET 4.7.1 on
    # some Windows machines. The 2-argument overload into a fresh directory works
    # on every supported .NET Framework/PowerShell.
    $extract = Join-Path $tmp "extract"
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $extract)
    $repo = Get-ChildItem -Path $extract -Directory | Select-Object -First 1
    if (-not $repo) { throw "Could not unpack the omp-custom archive." }
    $script:DownloadedDir = $tmp
    return $repo.FullName
}

function Get-FileSha256([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        return [System.BitConverter]::ToString($sha.ComputeHash($stream)).Replace("-", "")
    } finally {
        $stream.Dispose()
        $sha.Dispose()
    }
}

function Install-File([string]$Source, [string]$Dest, [string]$Rel) {
    if ((Test-Path $Dest) -and ((Get-FileSha256 $Dest) -ne (Get-FileSha256 $Source))) {
        $backupPath = Join-Path $BackupDir $Rel
        New-Item -ItemType Directory -Force -Path (Split-Path $backupPath) | Out-Null
        Copy-Item -Force $Dest $backupPath
        Write-Host "backup:    $Rel"
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $Dest) | Out-Null
    Copy-Item -Force $Source $Dest
    Write-Host "installed: $Rel"
}

function Install-Tree([string]$SourceRoot, [string]$DestRoot, [string]$RelPrefix) {
    Get-ChildItem -Path $SourceRoot -File -Recurse -Force | ForEach-Object {
        $rel = $_.FullName.Substring($SourceRoot.Length).TrimStart([char[]]@('\', '/'))
        Install-File $_.FullName (Join-Path $DestRoot $rel) (($RelPrefix + '/' + $rel) -replace '\\', '/')
    }
}

function Add-UserPath([string]$Dir) {
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $userPath) { $userPath = "" }
    if (-not (($userPath -split ';') -contains $Dir)) {
        $newPath = if ($userPath) { "$userPath;$Dir" } else { $Dir }
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        Write-Host "Added to PATH: $Dir (open a new terminal to use new commands)"
    }
    if (-not (($env:Path -split ';') -contains $Dir)) { $env:Path = "$Dir;$env:Path" }
}

function Write-CmdShim([string]$Name, [string]$Ps1Name) {
    $cmd = Join-Path $InstallDir "$Name.cmd"
    $body = "@echo off`r`npowershell -NoProfile -ExecutionPolicy Bypass -File `"%~dp0$Ps1Name`" %*`r`n"
    Set-Content -Path $cmd -Value $body -Encoding ASCII
    Write-Host "installed: $InstallDir\$Name.cmd"
}

function Build-WebSource([string]$WebDir) {
    Write-UpdateProgress 46 "web_build" "omp-web (source)"
    Write-Host "Building omp-web from source..."
    Push-Location $WebDir
    try {
        & cargo build --release --quiet
        if ($LASTEXITCODE -eq 0 -and (Test-Path (Join-Path $WebDir "target/release/omp-web.exe"))) {
            return (Join-Path $WebDir "target/release/omp-web.exe")
        }
    } finally {
        Pop-Location
    }
    return $null
}

function Install-Web {
    $webDir = Join-Path $RepoDir "apps/omp-web"
    $candidate = $null
    $forcePrebuilt = [bool]$env:OMP_CUSTOM_FORCE_PREBUILT
    $wantSource = (-not $forcePrebuilt) -and ($env:OMP_CUSTOM_BUILD_SOURCE -eq "1" -or $env:OMP_CUSTOM_BUILD_SOURCE -eq "true")
    $hasSource = (Test-Path (Join-Path $webDir "Cargo.toml")) -and [bool](Get-Command cargo -ErrorAction SilentlyContinue)
    if ($wantSource -and $hasSource) {
        $candidate = Build-WebSource $webDir
        if (-not $candidate) {
            Write-Warning "Source build failed; using the prebuilt omp-web binary instead."
        }
    }
    if (-not $candidate) {
        $tmp = Join-Path $InstallDir ".omp-web-server.download"
        New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
        Write-UpdateProgress 50 "web_download" $WebAsset
        Remove-Item -Force $tmp -ErrorAction SilentlyContinue
        $ok = $false
        $urls = @()
        if ($env:OMP_WEB_BINARY_URL) { $urls += $env:OMP_WEB_BINARY_URL }
        $urls += "https://github.com/$RepoSlug/releases/download/v$Version/$WebAsset"
        $urls += "https://github.com/$RepoSlug/releases/download/web-main/$WebAsset"
        foreach ($url in $urls) {
            try {
                $localUrl = $url
                if ($url.StartsWith("file://")) { $localUrl = $url.Substring(7) }
                if (Test-Path $localUrl) {
                    Copy-Item -Force $localUrl $tmp
                } else {
                    Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 -Uri $url -OutFile $tmp
                }
                if ((Test-Path $tmp) -and ((Get-Item $tmp).Length -gt 0)) { $ok = $true; break }
            } catch {
                Remove-Item -Force $tmp -ErrorAction SilentlyContinue
            }
        }
        if (-not $ok) {
            Remove-Item -Force $tmp -ErrorAction SilentlyContinue
            if ((-not $forcePrebuilt) -and $hasSource -and (-not $wantSource)) {
                Write-Host "Prebuilt download failed; trying a source build..."
                $candidate = Build-WebSource $webDir
            }
            if (-not $candidate) {
                throw "Could not download prebuilt $WebAsset and source build is unavailable. Set OMP_CUSTOM_BUILD_SOURCE=1 after installing Visual Studio C++ Build Tools, or check network access."
            }
        } else {
            $candidate = $tmp
        }
    }
    Write-UpdateProgress 62 "web_install" "omp-web-server.exe"
    $dest = Join-Path $InstallDir "omp-web-server.exe"
    $pointer = Join-Path $InstallDir "omp-web-server.path"
    $atomic = Join-Path $InstallDir ".omp-web-server.tmp.exe"
    $replaced = $false
    try {
        Copy-Item -Force $candidate $atomic
        Move-Item -Force $atomic $dest -ErrorAction Stop
        $replaced = $true
    } catch {
        Remove-Item -Force $atomic -ErrorAction SilentlyContinue
    }
    if ($replaced) {
        Set-Content -Path $pointer -Value "omp-web-server.exe" -Encoding ASCII
        Get-ChildItem -Path $InstallDir -Filter "omp-web-server-*.exe" -ErrorAction SilentlyContinue | ForEach-Object {
            Remove-Item -Force $_.FullName -ErrorAction SilentlyContinue
        }
        Write-Host "installed: omp-web-server.exe"
    } else {
        # Windows locks a running .exe. Keep the new binary beside it and point
        # the wrapper at it; the next restart picks it up without killing chats.
        $alt = "omp-web-server-$Version-$([guid]::NewGuid().ToString('N').Substring(0, 6)).exe"
        Copy-Item -Force $candidate (Join-Path $InstallDir $alt)
        Set-Content -Path $pointer -Value $alt -Encoding ASCII
        Write-Host "installed: $alt (omp-web is running; restart omp-web to switch)"
    }
    Remove-Item -Force (Join-Path $InstallDir ".omp-web-server.download") -ErrorAction SilentlyContinue
    Write-UpdateProgress 68 "web" "omp-web-server.exe"
}

try {
    Write-UpdateProgress 5 "prepare" ""
    $RepoDir = Get-RepoDir
    Write-UpdateProgress 10 "prepare" "repository ready"

    if (-not (Get-Command omp -ErrorAction SilentlyContinue)) {
        $ompInstallUrl = if ($env:OMP_CUSTOM_OMP_INSTALL_URL) { $env:OMP_CUSTOM_OMP_INSTALL_URL } else { "https://omp.sh/install.ps1" }
        Write-Host "omp not found; installing from $ompInstallUrl ..."
        Write-UpdateProgress 14 "engine" "installing omp"
        if (Test-Path $ompInstallUrl) {
            Invoke-Expression (Get-Content -Path $ompInstallUrl -Raw)
        } else {
            Invoke-Expression (Invoke-RestMethod -TimeoutSec 60 $ompInstallUrl)
        }
        $env:Path = "$InstallDir;$env:LOCALAPPDATA\omp;$env:Path"
    }
    Write-UpdateProgress 18 "engine" "omp ready"

    if (-not (Get-Command omp -ErrorAction SilentlyContinue)) {
        throw "omp is still not on PATH. Open a new terminal and run this script again."
    }

    $BackupDir = Join-Path (Join-Path $AgentDir "backups") (Get-Date -Format "yyyyMMdd-HHmmss")
    New-Item -ItemType Directory -Force -Path (Join-Path $AgentDir "extensions") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $AgentDir "themes") | Out-Null
    Write-UpdateProgress 24 "custom" "config, extensions, skills"

    Install-File (Join-Path $RepoDir "config/config.yml") (Join-Path $AgentDir "config.yml") "config.yml"
    Install-File (Join-Path $RepoDir "config/models.yml") (Join-Path $AgentDir "models.yml") "models.yml"
    Install-File (Join-Path $RepoDir "config/mcp.json") (Join-Path $AgentDir "mcp.json") "mcp.json"
    # Global agent rules (model-usage policy); Install-File backs up an existing copy.
    Install-File (Join-Path $RepoDir "config/AGENTS.md") (Join-Path $AgentDir "AGENTS.md") "AGENTS.md"

    Get-ChildItem -Path (Join-Path $RepoDir "extensions") | ForEach-Object {
        $rel = "extensions/" + $_.Name
        if ($_.PSIsContainer) {
            Install-Tree $_.FullName (Join-Path $AgentDir $rel) $rel
        } else {
            Install-File $_.FullName (Join-Path $AgentDir $rel) $rel
        }
    }

    Install-Tree (Join-Path $RepoDir "skills") (Join-Path $AgentDir "skills") "skills"

    Get-ChildItem -Path (Join-Path $RepoDir "themes") -Filter *.json | ForEach-Object {
        $rel = "themes/" + $_.Name
        Install-File $_.FullName (Join-Path $AgentDir $rel) $rel
    }
    Write-UpdateProgress 38 "custom" ""

    $VersionFile = Join-Path $RepoDir "VERSION"
    if (Test-Path $VersionFile) {
        $Version = (Get-Content $VersionFile -Raw).Trim()
    }
    Add-UserPath $InstallDir
    Write-UpdateProgress 42 "web" ""
    Install-Web
    $binDir = Join-Path $RepoDir "bin"
    foreach ($ps in @("omp-custom-update.ps1", "omp-web.ps1")) {
        $src = Join-Path $binDir $ps
        if (Test-Path $src) {
            $dst = Join-Path $InstallDir $ps
            Copy-Item -Force $src $dst
            Write-Host "installed: $InstallDir\$ps"
        }
    }
    Write-CmdShim "omp-custom-update" "omp-custom-update.ps1"
    Write-CmdShim "omp-web" "omp-web.ps1"
    Write-UpdateProgress 72 "custom" "CLI wrappers"
    $Stamp = @{
        version      = $Version
        commit       = ""
        installed_at = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    } | ConvertTo-Json -Compress
    # UTF-8 without BOM: Node/Rust JSON readers on every OS parse the stamp.
    $stampPath = Join-Path $AgentDir ".omp-custom.json"
    [System.IO.File]::WriteAllText($stampPath, $Stamp, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "installed: .omp-custom.json (v$Version)"
    Write-UpdateProgress 76 "stamp" "v$Version"

    if (Test-Path $BackupDir) {
        Write-Host "Previous files backed up to: $BackupDir"
    }

    if (-not $env:OMP_CUSTOM_SKIP_DEPS) {
        Write-UpdateProgress 78 "deps" ""
        if (Get-Command rtk -ErrorAction SilentlyContinue) {
            Write-Host "rtk: already installed"
        } elseif (Get-Command winget -ErrorAction SilentlyContinue) {
            Write-Host "Installing rtk (command rewriting for token savings)..."
            winget install --id rtk-ai.rtk --accept-source-agreements --accept-package-agreements --silent
            $env:Path = "$env:LOCALAPPDATA\Microsoft\WinGet\Links;$env:Path"
        } else {
            Write-Host "rtk missing: install https://github.com/rtk-ai/rtk (winget install rtk-ai.rtk)"
        }

        if (Get-Command graphify -ErrorAction SilentlyContinue) {
            Write-Host "graphifyy: already installed"
        } elseif (Get-Command uv -ErrorAction SilentlyContinue) {
            Write-Host "Installing graphifyy (for /graphify)..."
            uv tool install graphifyy
        } else {
            Write-Host "graphifyy missing: install uv, then 'uv tool install graphifyy'"
        }

        if (Get-Command playwright-cli -ErrorAction SilentlyContinue) {
            Write-Host "playwright-cli: already installed"
        } elseif (Get-Command npm -ErrorAction SilentlyContinue) {
            Write-Host "Installing @playwright/cli (for /skill:playwright-cli)..."
            npm install -g @playwright/cli@0.1.25
        } else {
            Write-Host "playwright-cli missing: install Node.js, then 'npm install -g @playwright/cli@0.1.25'"
        }

        # REA (MCP server), ~202 MB; skip with OMP_CUSTOM_SKIP_REA=1.
        if (-not $env:OMP_CUSTOM_SKIP_REA) {
            if (Get-Command rea -ErrorAction SilentlyContinue) {
                Write-Host "rea: already installed"
            } elseif (Get-Command npm -ErrorAction SilentlyContinue) {
                Write-Host "Installing rea-agents (MCP server for /skill:reverse-engineer-anything)..."
                npm install -g rea-agents@7.0.0
            } else {
                Write-Host "rea missing: install Node.js, then 'npm install -g rea-agents@7.0.0'"
            }
        }
    }

    Write-UpdateProgress 84 "custom" ""
    Write-Host "Done. Run 'omp' or 'omp-web' to verify."
}
finally {
    if ($DownloadedDir) {
        Remove-Item -Recurse -Force $DownloadedDir -ErrorAction SilentlyContinue
    }
}
