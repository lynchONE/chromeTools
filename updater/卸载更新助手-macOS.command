#!/bin/bash
# 原页播放 Chrome 扩展 · macOS 卸载 Native Messaging 热更新助手
set -euo pipefail

HOST_NAME="com.quietplay.chrometools.updater"
INSTALL_DIR="$HOME/Library/Application Support/QuietPlayChromeToolsUpdater"
TARGET_DIRS=(
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
  "$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts"
  "$HOME/Library/Application Support/Chromium/NativeMessagingHosts"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts"
)

echo "正在卸载「原页播放」本地热更新助手..."
for d in "${TARGET_DIRS[@]}"; do
  rm -f "$d/$HOST_NAME.json"
done
rm -rf "$INSTALL_DIR"
echo "卸载完成！已清理当前用户的浏览器注册文件与助手目录。"
echo ""
read -r -p "按回车键关闭窗口..."
