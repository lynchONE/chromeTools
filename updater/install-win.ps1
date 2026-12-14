# 原页播放 Chrome 扩展 · Windows 一键注册/卸载 Native Messaging 热更新助手（无需管理员权限）
param(
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$HOST_NAME = "com.quietplay.chrometools.updater"
$DEFAULT_EXT_ID = "didapcllkbckpgjeogbhnibhkfhaphdp"
$INSTALL_DIR = Join-Path $env:LOCALAPPDATA "QuietPlayChromeToolsUpdater"
$REG_ROOTS = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HOST_NAME",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HOST_NAME",
  "HKCU:\Software\Chromium\NativeMessagingHosts\$HOST_NAME",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HOST_NAME"
)

function Compute-ExtensionIdFromKey([string]$keyBase64) {
  if ([string]::IsNullOrWhiteSpace($keyBase64)) { return $DEFAULT_EXT_ID }
  try {
    $der = [Convert]::FromBase64String($keyBase64.Trim())
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $hash = $sha.ComputeHash($der)
    } finally {
      $sha.Dispose()
    }
    $sb = New-Object System.Text.StringBuilder
    for ($i = 0; $i -lt 16; $i++) {
      $b = $hash[$i]
      [void]$sb.Append([char]([int][char]'a' + (($b -shr 4) -band 0x0F)))
      [void]$sb.Append([char]([int][char]'a' + ($b -band 0x0F)))
    }
    return $sb.ToString()
  } catch {
    return $DEFAULT_EXT_ID
  }
}

if ($Uninstall) {
  Write-Host "正在卸载「原页播放」本地热更新助手..." -ForegroundColor Yellow
  foreach ($regPath in $REG_ROOTS) {
    if (Test-Path -LiteralPath $regPath) {
      Remove-Item -LiteralPath $regPath -Recurse -Force
    }
  }
  if (Test-Path -LiteralPath $INSTALL_DIR) {
    Remove-Item -LiteralPath $INSTALL_DIR -Recurse -Force
  }
  Write-Host "卸载完成！已清理当前用户的浏览器注册表项与助手目录。" -ForegroundColor Green
  exit 0
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$extDir = Split-Path -Parent $scriptDir
$manifestFile = Join-Path $extDir "manifest.json"
if (-not (Test-Path -LiteralPath $manifestFile -PathType Leaf)) {
  Write-Host "错误：未在扩展根目录找到 manifest.json（$extDir）。" -ForegroundColor Red
  Write-Host "请确保本脚本位于扩展文件夹内的 updater 子目录中再运行。" -ForegroundColor Red
  exit 1
}

$manifestText = [System.IO.File]::ReadAllText($manifestFile, [System.Text.Encoding]::UTF8)
$manifestObj = $manifestText | ConvertFrom-Json
$extId = Compute-ExtensionIdFromKey ([string]$manifestObj.key)
$extVersion = [string]$manifestObj.version

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host " 原页播放 Chrome 扩展 · 本地热更新助手安装程序" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "扩展目录：$extDir"
Write-Host "当前版本：v$extVersion"
Write-Host "扩展 ID ：$extId"
Write-Host ""

[System.IO.Directory]::CreateDirectory($INSTALL_DIR) | Out-Null
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

Copy-Item -LiteralPath (Join-Path $scriptDir "host-win.cmd") -Destination (Join-Path $INSTALL_DIR "host-win.cmd") -Force
Copy-Item -LiteralPath (Join-Path $scriptDir "host-win.ps1") -Destination (Join-Path $INSTALL_DIR "host-win.ps1") -Force
[System.IO.File]::WriteAllText((Join-Path $INSTALL_DIR "ext-dir.txt"), $extDir, $utf8NoBom)

$hostCmdPath = Join-Path $INSTALL_DIR "host-win.cmd"
$hostManifestPath = Join-Path $INSTALL_DIR "$HOST_NAME.json"
$hostManifest = [ordered]@{
  name = $HOST_NAME
  description = "原页播放 Chrome 扩展本地一键热更新助手"
  path = $hostCmdPath
  type = "stdio"
  allowed_origins = @("chrome-extension://$extId/")
}
$hostManifestJson = $hostManifest | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($hostManifestPath, $hostManifestJson, $utf8NoBom)

foreach ($regPath in $REG_ROOTS) {
  New-Item -Path $regPath -Force | Out-Null
  Set-ItemProperty -Path $regPath -Name "(default)" -Value $hostManifestPath
}

Write-Host "正在进行更新助手通信自检..." -ForegroundColor Cyan
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $hostCmdPath
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$proc = [System.Diagnostics.Process]::Start($psi)
try {
  $pingBytes = $utf8NoBom.GetBytes('{"action":"ping"}')
  $lenBytes = [BitConverter]::GetBytes([uint32]$pingBytes.Length)
  $proc.StandardInput.BaseStream.Write($lenBytes, 0, 4)
  $proc.StandardInput.BaseStream.Write($pingBytes, 0, $pingBytes.Length)
  $proc.StandardInput.BaseStream.Flush()
  $proc.StandardInput.Close()

  $outStream = $proc.StandardOutput.BaseStream
  $respLenBytes = New-Object byte[] 4
  $got = $outStream.Read($respLenBytes, 0, 4)
  if ($got -ne 4) {
    throw "自检未读取到助手响应长度头。"
  }
  $respLen = [BitConverter]::ToUInt32($respLenBytes, 0)
  $respBytes = New-Object byte[] $respLen
  $off = 0
  while ($off -lt $respLen) {
    $r = $outStream.Read($respBytes, $off, $respLen - $off)
    if ($r -le 0) { break }
    $off += $r
  }
  $respObj = ($utf8NoBom.GetString($respBytes)) | ConvertFrom-Json
  $proc.WaitForExit(5000) | Out-Null
  if (-not $respObj.ok) {
    throw "助手自检返回异常：$($respObj.error)"
  }
  Write-Host "自检通过！助手版本 v$($respObj.hostVersion)，已绑定扩展 v$($respObj.installedVersion)。" -ForegroundColor Green
} catch {
  Write-Host "警告：注册表已写入，但自检未通过：$($_.Exception.Message)" -ForegroundColor Yellow
  exit 1
}

Write-Host ""
Write-Host "安装成功！以后只需在浏览器点击扩展图标 -> 左下角版本号 -> 「检查更新 / 立即更新」即可一键热更新。" -ForegroundColor Green
Write-Host "提示：如果以后移动了本扩展文件夹位置，只需在新位置重新双击本脚本一次即可。" -ForegroundColor Gray
