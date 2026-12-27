param([Parameter(Mandatory)][string]$FFmpeg, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$av = '19.1.0'
$sha = 'AD3B5D28670C1FE1EA8D4754F723ED9A05748FC882FF1AF41455C9C76E6262B8'
$ff = (Resolve-Path $FFmpeg).Path
New-Item -ItemType Directory -Force $Out | Out-Null
$out = (Resolve-Path $Out).Path
$w = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
New-Item -ItemType Directory $w | Out-Null
Push-Location $w
function Run { $c = $args[0]; $rest = @($args | Select-Object -Skip 1); & $c @rest; if ($LASTEXITCODE) { throw "$c failed with $LASTEXITCODE" } }
Run uv venv -q --python 3.12.16 b
Run uv pip install -q -p b\Scripts\python.exe 'setuptools==84.2.1' 'cython>=3.3.0,<4' wheel delvewheel
Run curl.exe -sfL --retry 5 -o av.tar.gz "https://files.pythonhosted.org/packages/source/a/av/av-$av.tar.gz"
if ((Get-FileHash av.tar.gz).Hash -ne $sha) { throw 'Checksum mismatch: PyAV' }
Run tar -xzf av.tar.gz
Push-Location "av-$av"
..\b\Scripts\python.exe setup.py bdist_wheel "--ffmpeg-dir=$ff" *> ..\wheel.log
if ($LASTEXITCODE) { Get-Content ..\wheel.log -Tail 40; throw 'PyAV did not build' }
Pop-Location
Run b\Scripts\python.exe -m delvewheel repair --add-path "$ff\bin" -w wheels (Get-ChildItem "av-$av\dist\*.whl").FullName
Copy-Item wheels\*.whl $out
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
$redist = Get-ChildItem "$vs\VC\Redist\MSVC\*\x64" -Directory | Where-Object { Test-Path "$($_.FullName)\Microsoft.VC*.CRT" } | Sort-Object FullName | Select-Object -Last 1
$dll = New-Item -ItemType Directory -Force "$out\msvc"
Copy-Item "$($redist.FullName)\Microsoft.VC*.CRT\*.dll" $dll
Copy-Item "$($redist.FullName)\Microsoft.VC*.OpenMP\vcomp140.dll" $dll
Pop-Location
Get-ChildItem $out -Recurse -File | ForEach-Object { "$($_.Name) $($_.Length)" }
