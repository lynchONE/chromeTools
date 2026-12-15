# 原页播放 Chrome 扩展 · Windows 原生热更新宿主（Chrome Native Messaging stdio 协议，零第三方依赖）
$ErrorActionPreference = "Stop"

$HOST_VERSION = "1.1.1"
$ALLOWED_REPO = "lynchONE/chromeTools"
$HOST_DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$EXT_DIR_FILE = Join-Path $HOST_DIR "ext-dir.txt"
$PROTECTED_NAMES = @(".git", ".idea", ".vscode", "node_modules", ".DS_Store", "Thumbs.db")

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
} catch {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Read-ExactBytes([System.IO.Stream]$stream, [int]$count) {
  $buf = New-Object byte[] $count
  $offset = 0
  while ($offset -lt $count) {
    $read = $stream.Read($buf, $offset, $count - $offset)
    if ($read -le 0) {
      return $null
    }
    $offset += $read
  }
  return $buf
}

function Read-NativeMessage {
  $lenBytes = Read-ExactBytes -stream $stdin -count 4
  if ($null -eq $lenBytes) { return $null }
  $len = [BitConverter]::ToUInt32($lenBytes, 0)
  if ($len -lt 2 -or $len -gt 1048576) {
    throw "无效的 Native Messaging 消息长度：$len"
  }
  $payloadBytes = Read-ExactBytes -stream $stdin -count ([int]$len)
  if ($null -eq $payloadBytes) { return $null }
  $jsonText = $utf8NoBom.GetString($payloadBytes)
  return $jsonText | ConvertFrom-Json
}

function Write-NativeMessage([hashtable]$payload) {
  $jsonText = $payload | ConvertTo-Json -Compress -Depth 6
  $bytes = $utf8NoBom.GetBytes($jsonText)
  $lenBytes = [BitConverter]::GetBytes([uint32]$bytes.Length)
  $stdout.Write($lenBytes, 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

function Get-TargetExtDir {
  if (-not (Test-Path -LiteralPath $EXT_DIR_FILE)) {
    throw "未找到扩展目录记录，请重新双击运行「安装更新助手-Windows.cmd」。"
  }
  $raw = [System.IO.File]::ReadAllText($EXT_DIR_FILE, $utf8NoBom).Trim()
  if (-not $raw) {
    throw "扩展目录配置为空，请重新运行安装脚本。"
  }
  $full = [System.IO.Path]::GetFullPath($raw)
  if (-not (Test-Path -LiteralPath $full -PathType Container)) {
    throw "扩展目录不存在（可能已被移动）：$full。请在新目录重新运行安装脚本。"
  }
  $manifestPath = Join-Path $full "manifest.json"
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "目标目录中未找到 manifest.json，为安全起见已中止操作。"
  }
  return $full
}

function Read-ManifestObj([string]$dirPath) {
  $manifestPath = Join-Path $dirPath "manifest.json"
  $text = [System.IO.File]::ReadAllText($manifestPath, [System.Text.Encoding]::UTF8)
  return $text | ConvertFrom-Json
}

function Resolve-DownloadUrls([string]$refType, [string]$ref) {
  if ($refType -eq "tag") {
    if ([string]::IsNullOrWhiteSpace($ref) -or $ref -notmatch '^[A-Za-z0-9._-]{1,64}$') {
      throw "更新标签名称不合法，已拒绝下载。"
    }
    return @(
      "https://codeload.github.com/$ALLOWED_REPO/zip/refs/tags/$ref",
      "https://github.com/$ALLOWED_REPO/archive/refs/tags/$ref.zip"
    )
  }
  if ($refType -eq "branch") {
    if ($ref -cne "master") {
      throw "仅允许从主分支（master）拉取更新。"
    }
    return @(
      "https://codeload.github.com/$ALLOWED_REPO/zip/refs/heads/master",
      "https://github.com/$ALLOWED_REPO/archive/refs/heads/master.zip"
    )
  }
  throw "不支持的更新来源类型：$refType"
}

function Download-PackageZip([string[]]$urls, [string]$destZip) {
  $lastError = ""
  foreach ($url in $urls) {
    for ($attempt = 1; $attempt -le 2; $attempt++) {
      try {
        if (Test-Path -LiteralPath $destZip) {
          Remove-Item -LiteralPath $destZip -Force -ErrorAction SilentlyContinue
        }
        $req = [System.Net.HttpWebRequest]::Create($url)
        $req.Method = "GET"
        $req.Timeout = 60000
        $req.ReadWriteTimeout = 60000
        $req.AllowAutoRedirect = $true
        $req.UserAgent = "QuietPlay-ChromeTools-Updater/$HOST_VERSION"
        $resp = $req.GetResponse()
        try {
          $inStream = $resp.GetResponseStream()
          $outStream = [System.IO.File]::Open($destZip, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
          try {
            $inStream.CopyTo($outStream)
          } finally {
            $outStream.Close()
            $inStream.Close()
          }
        } finally {
          $resp.Close()
        }
        if ((Get-Item -LiteralPath $destZip).Length -gt 1024) {
          return
        }
        $lastError = "下载的安装包体积异常"
      } catch {
        $lastError = $_.Exception.Message
        Start-Sleep -Milliseconds (700 * $attempt)
      }
    }
  }
  throw "从 GitHub 下载最新版压缩包失败：$lastError"
}

function Expand-ZipSafely([string]$zipPath, [string]$extractDir) {
  [System.IO.Directory]::CreateDirectory($extractDir) | Out-Null
  $rootFull = [System.IO.Path]::GetFullPath($extractDir)
  if (-not $rootFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $rootFull += [System.IO.Path]::DirectorySeparatorChar
  }

  $archive = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    foreach ($entry in $archive.Entries) {
      $rel = $entry.FullName -replace '/', '\'
      if ([string]::IsNullOrWhiteSpace($rel)) { continue }
      if ([System.IO.Path]::IsPathRooted($rel)) {
        throw "压缩包包含非法绝对路径，已中止解压。"
      }
      $destPath = [System.IO.Path]::GetFullPath((Join-Path $rootFull $rel))
      if (-not $destPath.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "检测到压缩包路径穿越风险，已中止解压。"
      }
      if ($entry.FullName.EndsWith("/") -or $entry.FullName.EndsWith("\")) {
        [System.IO.Directory]::CreateDirectory($destPath) | Out-Null
      } else {
        $parent = Split-Path -Parent $destPath
        if ($parent) { [System.IO.Directory]::CreateDirectory($parent) | Out-Null }
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)
      }
    }
  } finally {
    $archive.Dispose()
  }
}

function Find-PackageRoot([string]$extractDir) {
  if (Test-Path -LiteralPath (Join-Path $extractDir "manifest.json") -PathType Leaf) {
    return $extractDir
  }
  $subDirs = @(Get-ChildItem -LiteralPath $extractDir -Directory)
  if ($subDirs.Count -eq 1) {
    $candidate = $subDirs[0].FullName
    if (Test-Path -LiteralPath (Join-Path $candidate "manifest.json") -PathType Leaf) {
      return $candidate
    }
  }
  throw "解压后的安装包中未找到根目录 manifest.json。"
}

function Test-IsProtectedPath([string]$relPath) {
  $segments = $relPath -split '[\\/]'
  foreach ($seg in $segments) {
    if ($PROTECTED_NAMES -contains $seg) { return $true }
  }
  return $false
}

# Windows PowerShell 5.1 的 -Recurse 在过滤前就会访问 .git 深层路径。
# 逐层判断，受保护目录连同其内容完全跳过。目录按先子后父的顺序返回。
function Get-ManagedItems([string]$rootDir, [switch]$Directories) {
  foreach ($item in (Get-ChildItem -LiteralPath $rootDir -Force)) {
    if ($PROTECTED_NAMES -contains $item.Name) { continue }
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
      throw "扩展目录内含链接，请将新版解压到独立目录再安装更新助手：$($item.FullName)"
    }
    if ($item.PSIsContainer) {
      Get-ManagedItems -rootDir $item.FullName -Directories:$Directories
      if ($Directories) { $item }
    } elseif (-not $Directories) {
      $item
    }
  }
}

function Copy-TreeSnapshot([string]$srcDir, [string]$dstDir) {
  [System.IO.Directory]::CreateDirectory($dstDir) | Out-Null
  $srcPrefix = [System.IO.Path]::GetFullPath($srcDir).TrimEnd('\') + '\'
  $files = Get-ManagedItems -rootDir $srcDir
  foreach ($f in $files) {
    $rel = $f.FullName.Substring($srcPrefix.Length)
    if (Test-IsProtectedPath $rel) { continue }
    $target = Join-Path $dstDir $rel
    $parent = Split-Path -Parent $target
    if ($parent) { [System.IO.Directory]::CreateDirectory($parent) | Out-Null }
    [System.IO.File]::Copy($f.FullName, $target, $true)
  }
}

function Remove-EmptyDirs([string]$rootDir) {
  $dirs = @(Get-ManagedItems -rootDir $rootDir -Directories)
  $prefix = [System.IO.Path]::GetFullPath($rootDir).TrimEnd('\') + '\'
  foreach ($d in $dirs) {
    $rel = $d.FullName.Substring($prefix.Length)
    if (Test-IsProtectedPath $rel) { continue }
    $children = @(Get-ChildItem -LiteralPath $d.FullName -Force)
    if ($children.Count -eq 0) {
      Remove-Item -LiteralPath $d.FullName -Force -ErrorAction SilentlyContinue
    }
  }
}

function Sync-ExtensionDirectory([string]$pkgRoot, [string]$extDir, [string]$backupDir) {
  Copy-TreeSnapshot -srcDir $extDir -dstDir $backupDir

  $pkgPrefix = [System.IO.Path]::GetFullPath($pkgRoot).TrimEnd('\') + '\'
  $extPrefix = [System.IO.Path]::GetFullPath($extDir).TrimEnd('\') + '\'

  $newFiles = @(Get-ManagedItems -rootDir $pkgRoot)
  $newRelSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
  $copiedCount = 0

  try {
    foreach ($f in $newFiles) {
      $rel = $f.FullName.Substring($pkgPrefix.Length)
      if (Test-IsProtectedPath $rel) { continue }
      [void]$newRelSet.Add($rel)
      $dest = Join-Path $extDir $rel
      $parent = Split-Path -Parent $dest
      if ($parent) { [System.IO.Directory]::CreateDirectory($parent) | Out-Null }
      [System.IO.File]::Copy($f.FullName, $dest, $true)
      $copiedCount += 1
    }

    # 删除新版本中已移除的旧托管文件（严格避开 .git / .idea / node_modules）
    $oldFiles = @(Get-ManagedItems -rootDir $extDir)
    foreach ($of in $oldFiles) {
      $rel = $of.FullName.Substring($extPrefix.Length)
      if (Test-IsProtectedPath $rel) { continue }
      if (-not $newRelSet.Contains($rel)) {
        Remove-Item -LiteralPath $of.FullName -Force -ErrorAction SilentlyContinue
      }
    }
    Remove-EmptyDirs -rootDir $extDir
    return $copiedCount
  } catch {
    $syncErr = $_.Exception.Message
    try {
      Copy-TreeSnapshot -srcDir $backupDir -dstDir $extDir
    } catch {
      # 回滚尽力而为
    }
    throw "覆盖扩展目录失败（已尝试恢复旧版本）：$syncErr"
  }
}

function Sync-SelfHostFiles([string]$pkgRoot) {
  $srcUpdater = Join-Path $pkgRoot "updater"
  if (-not (Test-Path -LiteralPath $srcUpdater -PathType Container)) { return }
  foreach ($name in @("host-win.ps1", "host-win.cmd")) {
    $src = Join-Path $srcUpdater $name
    $dst = Join-Path $HOST_DIR $name
    if ((Test-Path -LiteralPath $src -PathType Leaf) -and ($src -ne $dst)) {
      try { [System.IO.File]::Copy($src, $dst, $true) } catch {}
    }
  }
}

function Invoke-HandleMessage($msg) {
  $action = [string]$msg.action
  if ($action -eq "ping") {
    $extDir = Get-TargetExtDir
    $manifest = Read-ManifestObj $extDir
    return @{
      ok = $true
      hostVersion = $HOST_VERSION
      platform = "windows"
      repo = $ALLOWED_REPO
      extDir = $extDir
      installedVersion = [string]$manifest.version
    }
  }

  if ($action -eq "update") {
    $extDir = Get-TargetExtDir
    $oldManifest = Read-ManifestObj $extDir
    $oldVersion = [string]$oldManifest.version
    $oldKey = [string]$oldManifest.key

    $refType = if ($msg.refType) { [string]$msg.refType } else { "branch" }
    $ref = if ($msg.ref) { [string]$msg.ref } else { "master" }
    $urls = Resolve-DownloadUrls -refType $refType -ref $ref

    $workDir = Join-Path ([System.IO.Path]::GetTempPath()) ("quiet-play-updater-" + [Guid]::NewGuid().ToString("N"))
    $zipPath = Join-Path $workDir "package.zip"
    $extractDir = Join-Path $workDir "extract"
    $backupDir = Join-Path $workDir "backup"
    [System.IO.Directory]::CreateDirectory($workDir) | Out-Null

    try {
      Download-PackageZip -urls $urls -destZip $zipPath
      Expand-ZipSafely -zipPath $zipPath -extractDir $extractDir
      $pkgRoot = Find-PackageRoot -extractDir $extractDir
      $newManifest = Read-ManifestObj $pkgRoot
      if (-not $newManifest.manifest_version -or -not $newManifest.version) {
        throw "下载的新版本 manifest.json 缺少版本字段，已中止覆盖。"
      }
      if ($oldKey -and $newManifest.key -and ([string]$newManifest.key -ne $oldKey)) {
        throw "新版本扩展公钥与当前安装版本不一致，为防替换错项目已中止更新。"
      }

      $copied = Sync-ExtensionDirectory -pkgRoot $pkgRoot -extDir $extDir -backupDir $backupDir
      Sync-SelfHostFiles -pkgRoot $pkgRoot

      return @{
        ok = $true
        hostVersion = $HOST_VERSION
        platform = "windows"
        previousVersion = $oldVersion
        version = [string]$newManifest.version
        refType = $refType
        ref = $ref
        fileCount = $copied
      }
    } finally {
      Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  return @{
    ok = $false
    error = "不支持的更新助手指令：$action"
  }
}

try {
  $msg = Read-NativeMessage
  if ($null -eq $msg) { exit 0 }
  $result = Invoke-HandleMessage -msg $msg
  Write-NativeMessage -payload $result
} catch {
  try {
    Write-NativeMessage -payload @{
      ok = $false
      error = $_.Exception.Message
    }
  } catch {
    # 忽略 stdout 关闭异常
  }
  exit 1
}
