# ============================================================
# 净渡 PureFerry - 拉取运行时二进制
# 用途：从官方渠道下载 Node.js 与 Mihomo，解压到 runtime/ 与 core/
# 用法：powershell -ExecutionPolicy Bypass -File .\scripts\fetch-runtime.ps1
# ============================================================
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root     = Split-Path -Parent $PSScriptRoot
$Runtime  = Join-Path $Root 'runtime'
$Core     = Join-Path $Root 'core'
$Tmp      = Join-Path $env:TEMP ('pureferry-deps-' + [Guid]::NewGuid().ToString('N').Substring(0,8))

New-Item -ItemType Directory -Force -Path $Runtime, $Core, $Tmp | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Get-Zip($url, $out) {
  Write-Host "  -> $url" -ForegroundColor DarkGray
  Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing
}

# ---------- 1. Node.js ----------
$nodeExe = Join-Path $Runtime 'node.exe'
if (Test-Path -LiteralPath $nodeExe) {
  Write-Host "[1/2] runtime/node.exe 已存在，跳过" -ForegroundColor Yellow
} else {
  Write-Host "[1/2] 获取 Node.js LTS ..." -ForegroundColor Cyan
  $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
  $lts   = $index | Where-Object { $_.lts } | Select-Object -First 1
  $ver   = $lts.version
  Write-Host "  版本：$ver（$($lts.lts)）" -ForegroundColor DarkGray
  $zip = Join-Path $Tmp "node-$ver-win-x64.zip"
  Get-Zip "https://nodejs.org/dist/$ver/node-$ver-win-x64.zip" $zip
  $dir = Join-Path $Tmp 'node'
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $dir)
  $src = Get-ChildItem -LiteralPath $dir -Recurse -Filter 'node.exe' | Select-Object -First 1
  Copy-Item -LiteralPath $src.FullName -Destination $nodeExe -Force
  Write-Host "  OK -> runtime/node.exe" -ForegroundColor Green
}

# ---------- 2. Mihomo ----------
$mihomoExe = Join-Path $Core 'mihomo.exe'
if (Test-Path -LiteralPath $mihomoExe) {
  Write-Host "[2/2] core/mihomo.exe 已存在，跳过" -ForegroundColor Yellow
} else {
  Write-Host "[2/2] 获取 Mihomo 内核 ..." -ForegroundColor Cyan
  $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/MetaCubeX/mihomo/releases/latest' `
           -Headers @{ 'User-Agent' = 'PureFerry-fetch' } -UseBasicParsing
  $asset = $rel.assets |
    Where-Object { $_.name -match '^mihomo-windows-amd64-v.*\.zip$' } |
    Select-Object -First 1
  if (-not $asset) {
    $asset = $rel.assets | Where-Object { $_.name -match 'windows-amd64.*\.zip$' } | Select-Object -First 1
  }
  if (-not $asset) { throw "未找到 windows-amd64 发行包，请手动从 $($rel.html_url) 下载" }
  Write-Host "  版本：$($rel.tag_name) / $($asset.name)" -ForegroundColor DarkGray
  $zip = Join-Path $Tmp $asset.name
  Get-Zip $asset.browser_download_url $zip
  $dir = Join-Path $Tmp 'mihomo'
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $dir)
  $src = Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.exe' | Select-Object -First 1
  Copy-Item -LiteralPath $src.FullName -Destination $mihomoExe -Force
  Write-Host "  OK -> core/mihomo.exe" -ForegroundColor Green
}

Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host '依赖就绪，双击 启动净渡.vbs 即可运行。' -ForegroundColor Green
