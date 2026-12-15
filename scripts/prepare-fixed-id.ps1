# 为固定 ID 版本建立独立的加载路径，避免旧 ID 的失败记录影响同一目录。
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {
  $root = Split-Path -Parent $PSScriptRoot
  $manifest = [IO.File]::ReadAllText((Join-Path $root 'manifest.json')) | ConvertFrom-Json
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash([Convert]::FromBase64String($manifest.key))
  } finally {
    $sha.Dispose()
  }
  if ([BitConverter]::ToString($hash).Replace('-', '') -ne '3830f2bba12af694e617d817a570f73f5194a63459cb7e3527cad160e8aa6974') {
    throw '当前目录不是带有原页播放固定公钥的版本。请在新版扩展目录运行。'
  }

  $entry = Join-Path $env:LOCALAPPDATA 'QuietPlayChromeTools-FixedID'
  if ($root -eq $entry) {
    throw '请从原扩展目录运行此脚本。'
  }
  if ($entry.StartsWith(($root + '\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw '加载入口不能位于扩展目录内，请将扩展放在独立目录。'
  }
  if (-not (Test-Path -LiteralPath $entry)) {
    New-Item -ItemType Junction -Path $entry -Target $root | Out-Null
  }
  $link = Get-Item -LiteralPath $entry -Force
  if ($link.LinkType -ne 'Junction' -or @($link.Target).Count -ne 1 -or @($link.Target)[0] -ne $root) {
    throw "路径已被其他目录占用，未覆盖。请核对原扩展目录和入口 $entry"
  }
  Write-Host "原扩展目录为 $root"
  Write-Host '请保留原目录和以下入口。在 chrome://extensions 选择「加载未打包的扩展程序」，粘贴以下路径：'
  Write-Host $entry -ForegroundColor Cyan
  Write-Host '请勿移除当前新版。加载后核对扩展 ID 为 didapcllkbckpgjeogbhnibhkfhaphdp，完全退出并重开浏览器验证。'
} catch {
  Write-Host "无法准备加载入口。$($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
