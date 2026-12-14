#!/bin/bash
# 原页播放 Chrome 扩展 · macOS 一键注册 Native Messaging 热更新助手（无需管理员权限）
set -euo pipefail

HOST_NAME="com.quietplay.chrometools.updater"
DEFAULT_EXT_ID="didapcllkbckpgjeogbhnibhkfhaphdp"
INSTALL_DIR="$HOME/Library/Application Support/QuietPlayChromeToolsUpdater"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
EXT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MANIFEST_FILE="$EXT_DIR/manifest.json"

if [[ ! -f "$MANIFEST_FILE" ]]; then
  echo "错误：未在扩展根目录找到 manifest.json（$EXT_DIR）。"
  read -r -p "按回车键退出..."
  exit 1
fi

EXT_VER="$(MANIFEST_FILE="$MANIFEST_FILE" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const p = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey("MANIFEST_FILE"));
  const obj = JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null)));
  obj.version ? String(obj.version) : "";
' 2>/dev/null || echo "")"

EXT_KEY="$(MANIFEST_FILE="$MANIFEST_FILE" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const p = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey("MANIFEST_FILE"));
  const obj = JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null)));
  obj.key ? String(obj.key) : "";
' 2>/dev/null || echo "")"

EXT_ID="$DEFAULT_EXT_ID"
if [[ -n "$EXT_KEY" ]]; then
  HASH_HEX="$(printf '%s' "$EXT_KEY" | base64 -D 2>/dev/null | shasum -a 256 | awk '{print substr($1,1,32)}')"
  if [[ "${#HASH_HEX}" -eq 32 ]]; then
    EXT_ID="$(printf '%s' "$HASH_HEX" | tr '0123456789abcdef' 'abcdefghijklmnop')"
  fi
fi

echo "=================================================="
echo " 原页播放 Chrome 扩展 · macOS 本地热更新助手安装"
echo "=================================================="
echo "扩展目录：$EXT_DIR"
echo "当前版本：v$EXT_VER"
echo "扩展 ID ：$EXT_ID"
echo ""

mkdir -p "$INSTALL_DIR"
cp -f "$SCRIPT_DIR/host-mac.sh" "$INSTALL_DIR/host-mac.sh"
chmod +x "$INSTALL_DIR/host-mac.sh"
printf '%s' "$EXT_DIR" > "$INSTALL_DIR/ext-dir.txt"

HOST_PATH="$INSTALL_DIR/host-mac.sh"
MANIFEST_JSON="$(HOST_NAME="$HOST_NAME" HOST_PATH="$HOST_PATH" EXT_ID="$EXT_ID" /usr/bin/osascript -l JavaScript -e '
  ObjC.import("Foundation");
  const env = $.NSProcessInfo.processInfo.environment;
  const get = k => ObjC.unwrap(env.objectForKey(k)) || "";
  JSON.stringify({
    name: get("HOST_NAME"),
    description: "原页播放 Chrome 扩展本地一键热更新助手",
    path: get("HOST_PATH"),
    type: "stdio",
    allowed_origins: ["chrome-extension://" + get("EXT_ID") + "/"]
  }, null, 2);
')"

TARGET_DIRS=(
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
  "$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts"
  "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"
)

for d in "${TARGET_DIRS[@]}"; do
  mkdir -p "$d"
  printf '%s\n' "$MANIFEST_JSON" > "$d/$HOST_NAME.json"
done

echo "安装成功！以后只需在浏览器点击扩展图标 -> 左下角版本号 -> 「检查更新 / 立即更新」即可一键热更新。"
echo "提示：如以后移动扩展文件夹位置，在新位置重新双击本脚本一次即可。"
echo ""
read -r -p "按回车键关闭窗口..."
