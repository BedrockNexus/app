# Builds the folder loader (LeviLauncher.dll) that ships with the app, from
# LiteLDev's own source at a pinned commit. See
# src-tauri/resources/loader/README.txt.
#
# Needs git and the Visual Studio C++ build tools. Run from anywhere:
#   powershell -ExecutionPolicy Bypass -File scripts/build-loader.ps1

$ErrorActionPreference = 'Stop'

$repository = 'https://github.com/LiteLDev/LeviLauncher.git'
$commit = '5eaed9deef43ad6f3b5c831df60d058768f17a61' # v1.2.0-beta.7
$jsonUrl = 'https://raw.githubusercontent.com/nlohmann/json/v3.11.3/single_include/nlohmann/json.hpp'
$jsonHash = '9BEA4C8066EF4A1C206B2BE5A36302F8926F7FDC6087AF5D20B417D0CF103EA6'

$app = Split-Path -Parent $PSScriptRoot
$work = Join-Path $app 'src-tauri\target\loader'
$out = Join-Path $app 'src-tauri\resources\loader\LeviLauncher.dll'

function Assert-Exit([string]$what) {
	if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)." }
}

if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force "$work\source", "$work\build\nlohmann" | Out-Null

git -C "$work\source" init --quiet
Assert-Exit 'git init'
git -C "$work\source" fetch --quiet --depth 1 $repository $commit
Assert-Exit 'Downloading the source'
git -C "$work\source" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
Assert-Exit 'git checkout'

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$json = "$work\build\nlohmann\json.hpp"
Invoke-WebRequest -UseBasicParsing $jsonUrl -OutFile $json
if ((Get-FileHash $json -Algorithm SHA256).Hash -ne $jsonHash) {
	throw 'nlohmann/json does not match its pinned hash.'
}

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$studio = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $studio) { throw 'The Visual Studio C++ build tools were not found.' }

# The same files and settings as native/levilauncher/xmake.lua.
$build = @"
@echo off
call "$studio\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
cd /d "$work\source\native\levilauncher" || exit /b 1
cl /nologo /LD /MD /O2 /EHsc /std:c++20 /utf-8 /W4 /DNDEBUG /DWIN32_LEAN_AND_MEAN /DNOMINMAX /DUNICODE /D_UNICODE ^
 /I "$work\build" /Fo"$work\build\\" /Fe"$work\build\LeviLauncher.dll" ^
 src\core\dllmain.cpp src\core\exports.cpp src\core\logger.cpp ^
 src\config\version_config.cpp src\config\mod_loader.cpp ^
 src\hook\iat_hook.cpp src\hook\folder_redirect.cpp src\hook\winrt_activation.cpp ^
 src\utils\windows_paths.cpp shell32.lib ole32.lib uuid.lib runtimeobject.lib
"@
[IO.File]::WriteAllText("$work\build.cmd", $build)
& cmd.exe /c "$work\build.cmd"
Assert-Exit 'Compiling the loader'

Copy-Item -Force "$work\build\LeviLauncher.dll" $out
Write-Output "Built $out ($((Get-Item $out).Length) bytes)"
