#!/bin/bash
# 原页播放 Chrome 扩展 · macOS 原生热更新宿主（Chrome Native Messaging stdio 协议，纯系统自带工具零依赖）
set -euo pipefail

HOST_VERSION="1.1.2"
exec 3>&1
ALLOWED_REPO="lynchONE/chromeTools"
HOST_DIR="$(cd "$(dirname "$0")" && pwd)"
EXT_DIR_FILE="$HOST_DIR/ext-dir.txt"

write_native_json() {
  local json="$1"
  local n b0 b1 b2 b3
  n="$(printf '%s' "$json" | LC_ALL=C wc -c | tr -d ' ')"
  b0=$(( n & 255 ))
  b1=$(( (n >> 8) & 255 ))
  b2=$(( (n >> 16) & 255 ))
  b3=$(( (n >> 24) & 255 ))
  printf "\\$(printf '%03o' "$b0")\\$(printf '%03o' "$b1")\\$(printf '%03o' "$b2")\\$(printf '%03o' "$b3")%s" "$json"
}

send_error() {
  local err_msg="$1"
  local json
  json="$(ERR_MSG="$err_msg" /usr/bin/osascript -l JavaScript -e '
    ObjC.import("Foundation");
    const env = $.NSProcessInfo.processInfo.environment;
    const msg = ObjC.unwrap(env.objectForKey("ERR_MSG")) || "更新助手执行失败";
    JSON.stringify({ ok: false, error: msg });
  ')"
  # 即使在命令替换内失败，错误帧也必须直接返回浏览器。
  write_native_json "$json" >&3
  exit 1
}

read_native_message() {
  local hex_bytes b0 b1 b2 b3 msg_len
  hex_bytes="$(dd bs=1 count=4 2>/dev/null | od -An -tu1 | tr '\n' ' ' | tr -s ' ')"
  read -r b0 b1 b2 b3 <<< "$hex_bytes"
  if [[ -z "${b3:-}" ]]; then
    exit 0
  fi
  msg_len=$(( b0 + b1 * 256 + b2 * 65536 + b3 * 16777216 ))
  if (( msg_len < 2 || msg_len > 1048576 )); then
    send_error "无效的 Native Messaging 消息长度：$msg_len"
  fi
  dd bs=1 count="$msg_len" 2>/dev/null
}

get_target_ext_dir() {
  if [[ ! -f "$EXT_DIR_FILE" ]]; then
    send_error "未找到扩展目录记录，请重新双击运行「安装更新助手-macOS.command」。"
  fi
  local dir
  dir="$(tr -d '\r\n' < "$EXT_DIR_FILE")"
  if [[ -z "$dir" || ! -d "$dir" ]]; then
    send_error "扩展目录不存在（可能已被移动）：${dir:-空}。请在新目录重新运行安装脚本。"
  fi
  if [[ ! -f "$dir/manifest.json" ]]; then
    send_error "目标目录中未找到 manifest.json，为安全起见已中止操作。"
  fi
  printf '%s' "$dir"
}

read_manifest_field() {
  local file="$1"
  local field="$2"
  MANIFEST_FILE="$file" FIELD_NAME="$field" /usr/bin/osascript -l JavaScript -e '
    ObjC.import("Foundation");
    const env = $.NSProcessInfo.processInfo.environment;
    const p = ObjC.unwrap(env.objectForKey("MANIFEST_FILE"));
    const k = ObjC.unwrap(env.objectForKey("FIELD_NAME"));
    const str = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null));
    const obj = JSON.parse(str);
    obj[k] == null ? "" : String(obj[k]);
  '
}

RAW_MSG="$(read_native_message)"
ACTION="$(RAW_JSON="$RAW_MSG" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const raw = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey("RAW_JSON"));
  const obj = JSON.parse(raw);
  obj.action ? String(obj.action) : "";
' 2>/dev/null || true)"

if [[ "$ACTION" == "ping" ]]; then
  EXT_DIR="$(get_target_ext_dir)"
  CUR_VER="$(read_manifest_field "$EXT_DIR/manifest.json" "version" 2>/dev/null || true)"
  RESP="$(HOST_VER="$HOST_VERSION" REPO="$ALLOWED_REPO" EXT_DIR="$EXT_DIR" CUR_VER="$CUR_VER" /usr/bin/osascript -l JavaScript -e '
    ObjC.import("Foundation");
    const env = $.NSProcessInfo.processInfo.environment;
    const get = k => ObjC.unwrap(env.objectForKey(k)) || "";
    JSON.stringify({
      ok: true,
      hostVersion: get("HOST_VER"),
      platform: "macos",
      repo: get("REPO"),
      extDir: get("EXT_DIR"),
      installedVersion: get("CUR_VER")
    });
  ')"
  write_native_json "$RESP"
  exit 0
fi

if [[ "$ACTION" != "update" ]]; then
  send_error "不支持的更新助手指令：${ACTION:-空}"
fi

REF_TYPE="$(RAW_JSON="$RAW_MSG" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const obj = JSON.parse(ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey("RAW_JSON")));
  obj.refType ? String(obj.refType) : "branch";
')"
REF="$(RAW_JSON="$RAW_MSG" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const obj = JSON.parse(ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey("RAW_JSON")));
  obj.ref ? String(obj.ref) : "master";
')"

if [[ "$REF_TYPE" == "tag" ]]; then
  if [[ ! "$REF" =~ ^[A-Za-z0-9._-]{1,64}$ || "$REF" == .* || "$REF" == *..* || "$REF" == *. || "$REF" == *.lock ]]; then
    send_error "更新标签名称不合法，已拒绝下载。"
  fi
  URL="https://codeload.github.com/$ALLOWED_REPO/zip/refs/tags/$REF"
elif [[ "$REF_TYPE" == "branch" ]]; then
  if [[ "$REF" != "master" ]]; then
    send_error "仅允许从主分支（master）拉取更新。"
  fi
  URL="https://codeload.github.com/$ALLOWED_REPO/zip/refs/heads/master"
else
  send_error "不支持的更新来源类型：$REF_TYPE"
fi

EXT_DIR="$(get_target_ext_dir)"
OLD_VER="$(read_manifest_field "$EXT_DIR/manifest.json" "version" 2>/dev/null || true)"
OLD_KEY="$(read_manifest_field "$EXT_DIR/manifest.json" "key" 2>/dev/null || true)"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/quiet-play-updater.XXXXXX")"
cleanup() {
  if [[ -z "${KEEP_BACKUP:-}" ]]; then rm -rf "$WORK_DIR" >/dev/null 2>&1 || true; fi
  if [[ -n "${STAGED_HOST:-}" ]]; then rm -f "$STAGED_HOST" || true; fi
}
trap cleanup EXIT

ZIP_PATH="$WORK_DIR/package.zip"
EXTRACT_DIR="$WORK_DIR/extract"
BACKUP_DIR="$WORK_DIR/backup"
mkdir -p "$EXTRACT_DIR" "$BACKUP_DIR"

if ! curl -fsSL --max-redirs 0 --connect-timeout 20 --max-time 60 --retry 2 \
    -H 'Cache-Control: no-cache' -A "QuietPlay-ChromeTools-Updater/$HOST_VERSION" "$URL" -o "$ZIP_PATH"; then
  send_error "从 GitHub 下载最新版压缩包失败，请检查网络或代理设置。"
fi

# 解压前严格校验 Zip Slip（禁止绝对路径、.. 路径段及符号链接）
unzip -Z -1 "$ZIP_PATH" > "$WORK_DIR/paths" || send_error "压缩包目录损坏。"
unzip -Z "$ZIP_PATH" > "$WORK_DIR/types" || send_error "压缩包目录损坏。"
if grep -Eq '(^/|^\.\./|/\.\./|/\.\.$|^\.\.$)' "$WORK_DIR/paths"; then
  send_error "检测到压缩包路径穿越风险，已中止解压。"
fi
if grep -Eq '^l' "$WORK_DIR/types"; then
  send_error "检测到压缩包包含非常规符号链接，已中止解压。"
fi

unzip -q "$ZIP_PATH" -d "$EXTRACT_DIR" || send_error "解压最新版压缩包失败。"

PKG_ROOT=""
if [[ -f "$EXTRACT_DIR/manifest.json" ]]; then
  PKG_ROOT="$EXTRACT_DIR"
else
  shopt -s nullglob
  SUBDIRS=("$EXTRACT_DIR"/*/)
  shopt -u nullglob
  if [[ "${#SUBDIRS[@]}" -eq 1 && -f "${SUBDIRS[0]}manifest.json" ]]; then
    PKG_ROOT="${SUBDIRS[0]%/}"
  fi
fi
if [[ -z "$PKG_ROOT" ]]; then
  send_error "解压后的安装包中未找到根目录 manifest.json。"
fi

NEW_MV="$(read_manifest_field "$PKG_ROOT/manifest.json" "manifest_version" 2>/dev/null || true)"
NEW_VER="$(read_manifest_field "$PKG_ROOT/manifest.json" "version" 2>/dev/null || true)"
NEW_KEY="$(read_manifest_field "$PKG_ROOT/manifest.json" "key" 2>/dev/null || true)"
if [[ "$NEW_MV" != 3 || -z "$OLD_KEY" || "$OLD_KEY" != "$NEW_KEY" ]]; then
  send_error "扩展清单或公钥不一致，已停止更新。"
fi
KEY_HASH="$(printf '%s' "$NEW_KEY" | base64 -D | shasum -a 256 | awk '{print $1}')" || send_error "扩展公钥无效。"
if [[ "$KEY_HASH" != 3830f2bba12af694e617d817a570f73f5194a63459cb7e3527cad160e8aa6974 ]]; then
  send_error "扩展公钥与固定扩展 ID 不匹配。"
fi
if ! RAW_JSON="$RAW_MSG" OLD_VER="$OLD_VER" NEW_VER="$NEW_VER" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const get = k => ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey(k));
  const msg = JSON.parse(get("RAW_JSON"));
  const old = get("OLD_VER"), next = get("NEW_VER");
  function parts(v) {
    if (!/^\d+(\.\d+){0,3}$/.test(v)) throw Error("版本号无效");
    const a = v.split(".");
    if (a.some(n => Number(n) > 65535 || String(Number(n)) !== n)) throw Error("版本号无效");
    return a.map(Number);
  }
  function compare(a, b) {
    const x = parts(a), y = parts(b);
    for (let i = 0; i < 4; i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  if (msg.currentVersion && msg.currentVersion !== old || compare(next, old) <= 0 ||
      msg.expectedVersion && next !== msg.expectedVersion &&
      (msg.refType === "tag" || compare(next, msg.expectedVersion) < 0)) throw Error("版本不一致");
' >/dev/null 2>&1; then
  send_error "更新包版本不符或不高于本地版本，请重新加载扩展并检查更新。"
fi

# 整包覆盖及回滚均不按文件时间或大小跳过文件。保护项也可能是工作树的 .git 文件。
SYNC_ARGS=(-aI --whole-file --delete --exclude='.git' --exclude='.idea' --exclude='.vscode' --exclude='node_modules' --exclude='.DS_Store' --exclude='Thumbs.db')
if [[ "$(get_target_ext_dir)" != "$EXT_DIR" || "$(read_manifest_field "$EXT_DIR/manifest.json" version)" != "$OLD_VER" ]]; then
  send_error "下载期间绑定目录或版本发生变化，请重新检测。"
fi
rsync "${SYNC_ARGS[@]}" "$EXT_DIR/" "$BACKUP_DIR/" || send_error "备份旧版扩展目录失败。"

# 使用同目录临时副本替换宿主，避免直接改写正在执行的脚本。
install_host() {
  [[ -f "$PKG_ROOT/updater/host-mac.sh" ]] || return 0
  STAGED_HOST="$(mktemp "$HOST_DIR/host.XXXXXX")" &&
    cp "$PKG_ROOT/updater/host-mac.sh" "$STAGED_HOST" &&
    chmod +x "$STAGED_HOST" &&
    mv -f "$STAGED_HOST" "$HOST_DIR/host-mac.sh"
}
if ! rsync "${SYNC_ARGS[@]}" "$PKG_ROOT/" "$EXT_DIR/" || ! install_host; then
  if ! rsync "${SYNC_ARGS[@]}" "$BACKUP_DIR/" "$EXT_DIR/"; then
    KEEP_BACKUP=1
    send_error "自动恢复不完整，请从「$BACKUP_DIR」恢复旧版。"
  fi
  send_error "覆盖扩展目录失败，已恢复旧版本。"
fi

RESP="$(HOST_VER="$HOST_VERSION" OLD_VER="$OLD_VER" NEW_VER="$NEW_VER" REF_TYPE="$REF_TYPE" REF="$REF" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const env = $.NSProcessInfo.processInfo.environment;
  const get = k => ObjC.unwrap(env.objectForKey(k)) || "";
  JSON.stringify({
    ok: true,
    hostVersion: get("HOST_VER"),
    platform: "macos",
    previousVersion: get("OLD_VER"),
    version: get("NEW_VER"),
    refType: get("REF_TYPE"),
    ref: get("REF")
  });
')"
write_native_json "$RESP"
