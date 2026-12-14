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

function Install-HelperFile([string]$Path, [byte[]]$Content) {
  # 浏览器可能正在读取宿主清单。内容相同时无需写权限，变更时在同目录写好再替换。
  $tempPath = "$Path.$([Guid]::NewGuid().ToString('N')).tmp"
  $prepared = $false
  try {
    for ($attempt = 0; ; $attempt++) {
      try {
        $exists = [IO.File]::Exists($Path)
        if ($exists -and [Linq.Enumerable]::SequenceEqual([IO.File]::ReadAllBytes($Path), $Content)) {
          return
        }
        if (-not $prepared) {
          [IO.File]::WriteAllBytes($tempPath, $Content)
          $prepared = $true
        }
        if ($exists) {
          # Windows PowerShell 5.1 会把普通 $null 转为空字符串，此处需要真正的空备份路径。
          [IO.File]::Replace($tempPath, $Path, [System.Management.Automation.Language.NullString]::Value)
        } else {
          [IO.File]::Move($tempPath, $Path)
        }
        return
      } catch {
        $cause = $_.Exception.GetBaseException()
        $code = $cause.HResult -band 0xffff
        # 32/33 为共享冲突或文件锁，80/183 表示另一安装进程已先创建了文件。
        if ($code -notin 32, 33, 80, 183) {
          throw "无法安装文件「$Path」：$($cause.Message)"
        }
        if ($attempt -ge 4) {
          throw "文件仍被占用：$Path"
        }
        if ($attempt -eq 0) {
          Write-Host "文件正在使用，正在自动重试：$Path" -ForegroundColor Yellow
        }
        Start-Sleep -Milliseconds 250
      }
    }
  } finally {
    if ([IO.File]::Exists($tempPath)) {
      Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
    }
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

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Install-Helper([string]$targetDir) {
  [IO.Directory]::CreateDirectory($targetDir) | Out-Null
  $hostCmdPath = Join-Path $targetDir "host-win.cmd"
  $hostManifestPath = Join-Path $targetDir "$HOST_NAME.json"
  $hostManifest = [ordered]@{
    name = $HOST_NAME
    description = "原页播放 Chrome 扩展本地一键热更新助手"
    path = $hostCmdPath
    type = "stdio"
    allowed_origins = @("chrome-extension://$extId/")
  }
  $hostManifestJson = $hostManifest | ConvertTo-Json -Depth 4
  Install-HelperFile $hostManifestPath ($utf8NoBom.GetBytes($hostManifestJson))
  foreach ($name in @("host-win.cmd", "host-win.ps1")) {
    Install-HelperFile (Join-Path $targetDir $name) ([IO.File]::ReadAllBytes((Join-Path $scriptDir $name)))
  }
  Install-HelperFile (Join-Path $targetDir "ext-dir.txt") ($utf8NoBom.GetBytes($extDir))

  Write-Host "正在进行更新助手通信自检..." -ForegroundColor Cyan
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $hostCmdPath
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  # Windows PowerShell 5.1 从控制台继承子进程输入编码。chcp 65001 下必须去掉
  # UTF-8 BOM，否则 StandardInput 会在四字节消息长度之前写入 EF BB BF。
  $previousEncoding = [Console]::InputEncoding
  try {
    [Console]::InputEncoding = $utf8NoBom
    $proc = [System.Diagnostics.Process]::Start($psi)
  } finally {
    [Console]::InputEncoding = $previousEncoding
  }
  try {
    $pingBytes = $utf8NoBom.GetBytes('{"action":"ping"}')
    $lenBytes = [BitConverter]::GetBytes([uint32]$pingBytes.Length)
    $proc.StandardInput.BaseStream.Write($lenBytes, 0, 4)
    $proc.StandardInput.BaseStream.Write($pingBytes, 0, $pingBytes.Length)
    $proc.StandardInput.BaseStream.Flush()
    $proc.StandardInput.Close()

    if (-not $proc.WaitForExit(10000)) {
      throw "等待助手自检响应超时。"
    }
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
    if (-not $respObj.ok) {
      throw "助手自检返回异常：$($respObj.error)"
    }
    if ($respObj.extDir -ne $extDir -or $respObj.installedVersion -ne $extVersion) {
      throw "助手绑定的扩展目录或版本与当前安装不一致。"
    }
    Write-Host "自检通过！助手版本 v$($respObj.hostVersion)，已绑定扩展 v$($respObj.installedVersion)。" -ForegroundColor Green
  } finally {
    $proc.Dispose()
  }
  return $hostManifestPath
}

# 旧文件持续占用时整套切换，避免新清单仍指向被锁住的旧宿主。
# 优先复用备用目录，两个目录都不可用时再分配独立目录。
$targets = @(
  $INSTALL_DIR
  (Join-Path $INSTALL_DIR "standby")
  (Join-Path $INSTALL_DIR ("standby-" + [Guid]::NewGuid().ToString("N")))
)
foreach ($targetDir in $targets) {
  try {
    $hostManifestPath = Install-Helper $targetDir
    break
  } catch {
    if ($targetDir -eq $targets[-1]) {
      Write-Host "安装失败，未切换浏览器注册项：$($_.Exception.Message)" -ForegroundColor Red
      exit 1
    }
    Write-Host "当前目录的助手不可用，正在自动切换到备用目录。原因：$($_.Exception.Message)" -ForegroundColor Yellow
  }
}

try {
  foreach ($regPath in $REG_ROOTS) {
    if (-not (Test-Path -LiteralPath $regPath)) {
      New-Item -Path $regPath -Force | Out-Null
    }
    Set-ItemProperty -LiteralPath $regPath -Name "(default)" -Value $hostManifestPath
    if ((Get-Item -LiteralPath $regPath).GetValue("") -ne $hostManifestPath) {
      throw "注册项校验失败：$regPath"
    }
  }
} catch {
  Write-Host "助手自检通过，但浏览器注册失败：$($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
Write-Host "助手清单：$hostManifestPath"

Write-Host ""
Write-Host "安装成功！以后只需在浏览器点击扩展图标 -> 左下角版本号 -> 「检查更新 / 立即更新」即可一键热更新。" -ForegroundColor Green
Write-Host "提示：如果以后移动了本扩展文件夹位置，只需在新位置重新双击本脚本一次即可。" -ForegroundColor Gray
