# 原页播放 Chrome 扩展 · Windows 原生热更新宿主（Chrome Native Messaging stdio 协议，零第三方依赖）
$ErrorActionPreference = "Stop"

$HOST_VERSION = "1.1.2"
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
  $manifest = $text | ConvertFrom-Json
  if ($manifest.manifest_version -ne 3 -or $manifest.version -isnot [string] -or
      $manifest.version -notmatch '^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){0,3}\z') {
    throw "扩展清单版本无效，已停止更新。"
  }
  $parts = @($manifest.version.Split('.') | ForEach-Object { [int]$_ })
  if (($parts -gt 65535) -or -not ($parts -gt 0)) { throw "扩展版本号超出有效范围。" }
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash([Convert]::FromBase64String([string]$manifest.key))
    $hex = [BitConverter]::ToString($hash).Replace("-", "")
  } catch {
    throw "扩展清单的公钥无效，已停止更新。"
  } finally { $sha.Dispose() }
  if ($hex -ne "3830f2bba12af694e617d817a570f73f5194a63459cb7e3527cad160e8aa6974") {
    throw "扩展公钥与固定扩展 ID 不匹配，已停止更新。"
  }
  return $manifest
}

function ConvertTo-ComparableVersion([string]$value) {
  return [version](($value + ".0.0.0").Split('.')[0..3] -join '.')
}

function Resolve-DownloadUrls([string]$refType, [string]$ref) {
  if ($refType -eq "tag") {
    if ($ref -cnotmatch '^[A-Za-z0-9._-]{1,64}\z' -or $ref -match '(^\.|\.\.|\.($|lock$))') {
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
        $req.AllowAutoRedirect = $false
        $req.Headers["Cache-Control"] = "no-cache"
        $req.UserAgent = "QuietPlay-ChromeTools-Updater/$HOST_VERSION"
        $resp = $req.GetResponse()
        try {
          if ([int]$resp.StatusCode -ge 300 -and [int]$resp.StatusCode -lt 400) {
            if ($resp.Headers["Location"] -cne $urls[0] -or $url -ceq $urls[0]) {
              throw "压缩包重定向地址与目标不一致。"
            }
            $resp.Close()
            $req = [System.Net.HttpWebRequest]::Create($urls[0])
            $req.Timeout = $req.ReadWriteTimeout = 60000
            $req.AllowAutoRedirect = $false
            $req.UserAgent = "QuietPlay-ChromeTools-Updater/$HOST_VERSION"
            $resp = $req.GetResponse()
          }
          if ([int]$resp.StatusCode -ne 200) { throw "压缩包下载响应异常。" }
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
          # 网关可能返回状态码为 200 的错误页面，先验证 ZIP 目录再结束重试。
          [System.IO.Compression.ZipFile]::OpenRead($destZip).Dispose()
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
      if ($rel -match '(^|\\)\.\.(\\|$)|:') { throw "检测到压缩包路径穿越风险，已中止解压。" }
      if ((($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000) {
        throw "压缩包包含符号链接，已中止解压。"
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

# 在同一目录准备文件。共享冲突时短暂重试，避免截断正在使用的文件。
function Set-ManagedFile([string]$source, [string]$target) {
  $temp = Join-Path ([IO.Path]::GetDirectoryName($target)) ([IO.Path]::GetRandomFileName())
  try {
    if ($source) {
      [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
      [IO.File]::Copy($source, $temp)
    }
    for ($attempt = 0; ; $attempt++) {
      try {
        if (-not $source) {
          [IO.File]::Delete($target)
        } elseif ([IO.File]::Exists($target)) {
          [IO.File]::Replace($temp, $target, [System.Management.Automation.Language.NullString]::Value)
        } else {
          [IO.File]::Move($temp, $target)
        }
        return
      } catch {
        $cause = $_.Exception.GetBaseException()
        if (($cause.HResult -band 0xffff) -notin 32, 33) { throw }
        if ($attempt -ge 4) { throw "文件仍被占用，请关闭使用它的程序后重试：$target" }
        Start-Sleep -Milliseconds 250
      }
    }
  } finally {
    if ([IO.File]::Exists($temp)) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
  }
}

function Sync-ExtensionDirectory([string]$pkgRoot, [string]$extDir, [string]$backupDir) {
  Copy-TreeSnapshot -srcDir $extDir -dstDir $backupDir
  $pkgPrefix = [IO.Path]::GetFullPath($pkgRoot).TrimEnd('\') + '\'
  $extPrefix = [IO.Path]::GetFullPath($extDir).TrimEnd('\') + '\'
  $newPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  $changed = New-Object 'System.Collections.Generic.Stack[string]'
  $manifestName = "manifest.json"
  foreach ($f in (Get-ManagedItems -rootDir $pkgRoot)) {
    [void]$newPaths.Add($f.FullName.Substring($pkgPrefix.Length))
  }
  if (-not $newPaths.Contains($manifestName)) { throw "安装包缺少扩展清单。" }

  try {
    foreach ($rel in $newPaths) {
      if ($rel -eq $manifestName) { continue }
      Set-ManagedFile (Join-Path $pkgRoot $rel) (Join-Path $extDir $rel)
      $changed.Push($rel)
    }

    foreach ($old in (Get-ManagedItems -rootDir $extDir)) {
      $rel = $old.FullName.Substring($extPrefix.Length)
      if (-not $newPaths.Contains($rel)) {
        Set-ManagedFile "" $old.FullName
        $changed.Push($rel)
      }
    }
    Remove-EmptyDirs -rootDir $extDir
    # 最后提交清单，避免只写入一部分文件就让浏览器读到新版号。
    Set-ManagedFile (Join-Path $pkgRoot $manifestName) (Join-Path $extDir $manifestName)
    return $newPaths.Count
  } catch {
    $syncErr = $_.Exception.Message
    $restoreError = ""
    foreach ($rel in $changed) {
      try {
        $backup = Join-Path $backupDir $rel
        if (-not [IO.File]::Exists($backup)) { $backup = "" }
        Set-ManagedFile $backup (Join-Path $extDir $rel)
      } catch { $restoreError = $_.Exception.Message }
    }
    if ($restoreError) {
      $script:keepBackup = $true
      throw "覆盖扩展失败且自动恢复不完整，请从「$backupDir」恢复旧版。$syncErr；$restoreError"
    }
    Remove-EmptyDirs -rootDir $extDir
    throw "覆盖扩展目录失败，已恢复旧版本。$syncErr"
  }
}

function Sync-SelfHostFiles([string]$pkgRoot) {
  $srcUpdater = Join-Path $pkgRoot "updater"
  # 本机可能已单独修复助手，旧发布包不能把助手降回旧版。
  $hostScript = Join-Path $srcUpdater "host-win.ps1"
  if (-not [IO.File]::Exists($hostScript)) { return }
  if ([IO.File]::ReadAllText($hostScript) -notmatch '(?m)^\$HOST_VERSION\s*=\s*"([0-9.]+)"') {
    throw "无法识别安装包内的助手版本。"
  }
  if ([version]$Matches[1] -lt [version]$HOST_VERSION) { return }
  foreach ($name in @("host-win.ps1", "host-win.cmd")) {
    $src = Join-Path $srcUpdater $name
    $dst = Join-Path $HOST_DIR $name
    if (-not [IO.File]::Exists($src)) { continue }
    if ([IO.File]::Exists($dst) -and [Linq.Enumerable]::SequenceEqual([IO.File]::ReadAllBytes($src), [IO.File]::ReadAllBytes($dst))) { continue }
    Set-ManagedFile $src $dst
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
    if ($msg.currentVersion -and $msg.currentVersion -cne $oldVersion) {
      throw "磁盘版本与浏览器不一致，请重新加载扩展并核对助手绑定目录。"
    }

    $refType = if ($msg.refType) { [string]$msg.refType } else { "branch" }
    $ref = if ($msg.ref) { [string]$msg.ref } else { "master" }
    $urls = Resolve-DownloadUrls -refType $refType -ref $ref

    $workDir = Join-Path ([System.IO.Path]::GetTempPath()) ("quiet-play-updater-" + [Guid]::NewGuid().ToString("N"))
    $zipPath = Join-Path $workDir "package.zip"
    $extractDir = Join-Path $workDir "extract"
    $backupDir = Join-Path $workDir "backup"
    if ($workDir.StartsWith($extDir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
      throw "临时目录位于扩展目录中，请更换临时目录。"
    }
    $script:keepBackup = $false
    $mutex = [Threading.Mutex]::new($false, "Local\QuietPlayChromeToolsUpdater-didapcllkbckpgjeogbhnibhkfhaphdp")
    $locked = $false

    try {
      try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
      if (-not $locked) { throw "另一个浏览器正在更新扩展，请稍后再试。" }
      [System.IO.Directory]::CreateDirectory($workDir) | Out-Null
      Download-PackageZip -urls $urls -destZip $zipPath
      Expand-ZipSafely -zipPath $zipPath -extractDir $extractDir
      $pkgRoot = Find-PackageRoot -extractDir $extractDir
      $newManifest = Read-ManifestObj $pkgRoot
      if ($msg.expectedVersion -and $newManifest.version -cne $msg.expectedVersion -and
          ($refType -eq "tag" -or (ConvertTo-ComparableVersion $newManifest.version) -lt (ConvertTo-ComparableVersion $msg.expectedVersion))) {
        throw "检查结果为 v$($msg.expectedVersion)，下载包为 v$($newManifest.version)。请重新检查更新。"
      }
      if ((ConvertTo-ComparableVersion $newManifest.version) -le (ConvertTo-ComparableVersion $oldVersion)) {
        throw "更新包版本不高于本地版本，请重新检查更新。"
      }
      if ((Get-TargetExtDir) -ne $extDir -or (Read-ManifestObj $extDir).version -ne $oldVersion) {
        throw "下载期间绑定目录或本地版本已变更，请重新检测。"
      }

      $copied = Sync-ExtensionDirectory -pkgRoot $pkgRoot -extDir $extDir -backupDir $backupDir
      $warning = ""
      try { Sync-SelfHostFiles -pkgRoot $pkgRoot } catch {
        $warning = "扩展已更新，但助手升级失败，请重新运行安装脚本。"
      }

      return @{
        ok = $true
        hostVersion = $HOST_VERSION
        platform = "windows"
        previousVersion = $oldVersion
        version = [string]$newManifest.version
        refType = $refType
        ref = $ref
        fileCount = $copied
        warning = $warning
      }
    } finally {
      if ($locked) { $mutex.ReleaseMutex() }
      $mutex.Dispose()
      if (-not $script:keepBackup) {
        Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
      }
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
