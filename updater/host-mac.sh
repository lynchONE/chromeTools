#!/bin/bash
# 原页播放 Chrome 扩展 · macOS 原生热更新宿主（Chrome Native Messaging stdio 协议，纯系统自带工具零依赖）
set -euo pipefail

HOST_VERSION="1.1.0"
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
  write_native_json "$json"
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

URL1=""
URL2=""
if [[ "$REF_TYPE" == "tag" ]]; then
  if [[ ! "$REF" =~ ^[A-Za-z0-9._-]{1,64}$ ]]; then
    send_error "更新标签名称不合法，已拒绝下载。"
  fi
  URL1="https://codeload.github.com/$ALLOWED_REPO/zip/refs/tags/$REF"
  URL2="https://github.com/$ALLOWED_REPO/archive/refs/tags/$REF.zip"
elif [[ "$REF_TYPE" == "branch" ]]; then
  if [[ "$REF" != "master" ]]; then
    send_error "仅允许从主分支（master）拉取更新。"
  fi
  URL1="https://codeload.github.com/$ALLOWED_REPO/zip/refs/heads/master"
  URL2="https://github.com/$ALLOWED_REPO/archive/refs/heads/master.zip"
else
  send_error "不支持的更新来源类型：$REF_TYPE"
fi

EXT_DIR="$(get_target_ext_dir)"
OLD_VER="$(read_manifest_field "$EXT_DIR/manifest.json" "version" 2>/dev/null || true)"
OLD_KEY="$(read_manifest_field "$EXT_DIR/manifest.json" "key" 2>/dev/null || true)"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/quiet-play-updater.XXXXXX")"
cleanup() {
  rm -rf "$WORK_DIR" >/dev/null 2>&1 || true
}
trap cleanup EXIT

ZIP_PATH="$WORK_DIR/package.zip"
EXTRACT_DIR="$WORK_DIR/extract"
BACKUP_DIR="$WORK_DIR/backup"
mkdir -p "$EXTRACT_DIR" "$BACKUP_DIR"

DOWNLOADED=0
for u in "$URL1" "$URL2"; do
  if curl -fsSL --connect-timeout 20 --max-time 60 --retry 1 -A "QuietPlay-ChromeTools-Updater/$HOST_VERSION" "$u" -o "$ZIP_PATH"; then
    if [[ -s "$ZIP_PATH" ]]; then
      DOWNLOADED=1
      break
    fi
  fi
done
if [[ "$DOWNLOADED" -ne 1 ]]; then
  send_error "从 GitHub 下载最新版压缩包失败，请检查网络或代理设置。"
fi

# 解压前严格校验 Zip Slip（禁止绝对路径、.. 路径段及符号链接）
if unzip -Z -1 "$ZIP_PATH" | grep -Eq '(^/|^\.\./|/\.\./|/\.\.$|^\.\.$)'; then
  send_error "检测到压缩包路径穿越风险，已中止解压。"
fi
if unzip -Z "$ZIP_PATH" | grep -Eq '^l'; then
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
if [[ -z "$NEW_MV" || -z "$NEW_VER" ]]; then
  send_error "下载的新版本 manifest.json 缺少版本字段，已中止覆盖。"
fi
if [[ -n "$OLD_KEY" && -n "$NEW_KEY" && "$OLD_KEY" != "$NEW_KEY" ]]; then
  send_error "新版本扩展公钥与当前安装版本不一致，为防替换错项目已中止更新。"
fi

# 备份旧目录（排除开发目录）并事务式覆盖
rsync -a \
  --exclude='.git/' --exclude='.idea/' --exclude='.vscode/' --exclude='node_modules/' --exclude='.DS_Store' \
  "$EXT_DIR/" "$BACKUP_DIR/" || send_error "备份旧版扩展目录失败。"

if ! rsync -a --delete \
  --exclude='.git/' --exclude='.idea/' --exclude='.vscode/' --exclude='node_modules/' --exclude='.DS_Store' \
  "$PKG_ROOT/" "$EXT_DIR/"; then
  rsync -a \
    --exclude='.git/' --exclude='.idea/' --exclude='.vscode/' --exclude='node_modules/' --exclude='.DS_Store' \
    "$BACKUP_DIR/" "$EXT_DIR/" >/dev/null 2>&1 || true
  send_error "覆盖扩展目录失败，已尝试恢复旧版本。"
fi

# 顺带自更新宿主脚本
if [[ -f "$PKG_ROOT/updater/host-mac.sh" ]]; then
  cp -f "$PKG_ROOT/updater/host-mac.sh" "$HOST_DIR/host-mac.sh" >/dev/null 2>&1 || true
  chmod +x "$HOST_DIR/host-mac.sh" >/dev/null 2>&1 || true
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
