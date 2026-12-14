"""Linux 当前用户安装、通信自检及卸载，不修改系统配置。"""
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile

NAME = 'com.quietplay.chrometools.updater'
ORIGIN = 'chrome-extension://didapcllkbckpgjeogbhnibhkfhaphdp/'
ROOT = Path(__file__).resolve().parents[1]
CONFIG = Path(os.environ.get('CHROME_CONFIG_HOME') or os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config')
HOME = Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share') / 'QuietPlayChromeToolsUpdater'
HOST = HOME / 'host-linux.py'
BINDING = HOME / 'ext-dir.txt'
BROWSERS = ('google-chrome', 'chromium', 'microsoft-edge', 'BraveSoftware/Brave-Browser', 'qaxbrowser')
REGISTRATIONS = [CONFIG / browser / 'NativeMessagingHosts' / (NAME + '.json') for browser in BROWSERS]


def check_host(path):
    ping = b'{"action":"ping"}'
    reply = subprocess.check_output([str(path), ORIGIN], input=struct.pack('=I', len(ping)) + ping, timeout=8)
    if len(reply) < 4 or struct.unpack('=I', reply[:4])[0] != len(reply) - 4:
        raise ValueError('助手通信自检失败，返回长度异常。')
    result = json.loads(reply[4:])
    if not result.get('ok') or result.get('extDir') != str(ROOT) or result.get('platform') != 'linux':
        raise ValueError(result.get('error') or '助手绑定目录自检失败。')
    print(f"助手自检通过，已绑定 v{result['installedVersion']}：{ROOT}")


def install():
    if not os.access('/usr/bin/rsync', os.X_OK):
        raise ValueError('请先安装 rsync，再运行安装脚本。')
    if ROOT == HOME.resolve() or ROOT in HOME.resolve().parents:
        raise ValueError('助手必须安装在扩展目录之外。')
    HOME.mkdir(parents=True, exist_ok=True)
    # 先验证新副本，避免从错误的扩展目录重新安装时破坏旧绑定。
    with tempfile.TemporaryDirectory(dir=HOME) as temp:
        host = Path(temp) / HOST.name
        binding = Path(temp) / BINDING.name
        shutil.copyfile(ROOT / 'updater' / HOST.name, host)
        host.chmod(0o700)
        binding.write_text(str(ROOT), encoding='utf-8')
        check_host(host)
        host.replace(HOST)
        binding.replace(BINDING)

    manifest = dict(name=NAME, description='原页播放本地热更新助手', path=str(HOST),
                    type='stdio', allowed_origins=[ORIGIN])
    for path in REGISTRATIONS:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as temp:
            staged = Path(temp) / path.name
            staged.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            staged.replace(path)
    print('安装成功。请点击扩展左下角版本号 → 重新检测。移动扩展目录后需重新安装。')


def uninstall():
    for path in REGISTRATIONS:
        if path.is_file() and json.loads(path.read_text(encoding='utf-8')).get('path') == str(HOST):
            path.unlink()
    for path in (HOST, BINDING):
        if path.exists():
            path.unlink()
    if HOME.is_dir() and not any(HOME.iterdir()):
        HOME.rmdir()
    print('已卸载当前用户的 Linux 更新助手，扩展及浏览器数据未改动。')


if __name__ == '__main__':
    os.umask(0o077)
    try:
        if not HOME.is_absolute() or not CONFIG.is_absolute():
            raise ValueError('用户数据目录及配置目录必须使用绝对路径。')
        if sys.argv[1:] == ['--uninstall']:
            uninstall()
        else:
            install()
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        sys.exit(f'助手配置失败：{exc}')
