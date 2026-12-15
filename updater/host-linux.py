#!/usr/bin/python3 -I
"""原页播放 Linux 热更新助手。每次启动只处理一条 Native Messaging 消息。"""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

HOST_DIR = Path(__file__).resolve().parent
EXT_ID = 'didapcllkbckpgjeogbhnibhkfhaphdp'
REPO = 'lynchONE/chromeTools'
HOST_VERSION = '1.1.1'
PROTECTED = ('.git', '.idea', '.vscode', 'node_modules', '.DS_Store', 'Thumbs.db')


def version_parts(version):
    if not isinstance(version, str) or not re.fullmatch(r'(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){0,3}', version):
        raise ValueError('扩展版本号无效。')
    parts = tuple(map(int, version.split('.')))
    if not 0 < max(parts) <= 65535:
        raise ValueError('扩展版本号超出有效范围。')
    return parts + (0,) * (4 - len(parts))


def read_manifest(root):
    path = root / 'manifest.json'
    if not path.is_file() or path.is_symlink():
        raise ValueError('未找到有效的扩展清单，请确认目录并重新安装助手。')
    manifest = json.loads(path.read_text(encoding='utf-8-sig'))
    version = manifest.get('version', '')
    version_parts(version)
    if manifest.get('manifest_version') != 3:
        raise ValueError('扩展清单的版本字段无效。')
    key = base64.b64decode(manifest.get('key', ''), validate=True)
    digest = hashlib.sha256(key).hexdigest()[:32]
    if digest.translate(str.maketrans('0123456789abcdef', 'abcdefghijklmnop')) != EXT_ID:
        raise ValueError('扩展公钥与固定扩展 ID 不匹配，已中止操作。')
    return manifest


def download_url(kind, ref):
    if kind == 'branch' and ref == 'master':
        return f'https://codeload.github.com/{REPO}/zip/refs/heads/master'
    if (kind == 'tag' and isinstance(ref, str) and re.fullmatch(r'[A-Za-z0-9._-]{1,64}', ref)
            and '..' not in ref and not ref.startswith('.') and not ref.endswith(('.', '.lock'))):
        return f'https://codeload.github.com/{REPO}/zip/refs/tags/{ref}'
    raise ValueError('仅允许从 master 分支或合法的发布标签更新。')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError('更新下载地址发生重定向，已拒绝。')


def download(url, target):
    try:
        with urllib.request.build_opener(NoRedirect).open(url, timeout=60) as response, target.open('xb') as out:
            shutil.copyfileobj(response, out)
    except OSError as exc:
        raise ValueError('下载 GitHub 更新包失败，请检查网络或代理设置。') from exc


def extract_package(archive, dest):
    with zipfile.ZipFile(archive) as package:
        # 解压前逐项检查原始路径和 Unix 类型，禁止链接、特殊文件及路径穿越。
        for entry in package.infolist():
            name = entry.orig_filename
            parts = name.rstrip('/').split('/')
            if ('\\' in name or '\0' in name or re.match(r'^[A-Za-z]:', name)
                    or any(p in ('', '.', '..', '.git') for p in parts)):
                raise ValueError('更新包包含不安全的路径。')
            if stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR):
                raise ValueError('更新包包含符号链接或特殊文件。')
        for entry in package.infolist():
            path = Path(package.extract(entry, dest))
            if not entry.is_dir() and entry.external_attr >> 16 & 0o111:
                path.chmod(0o755)
    if (dest / 'manifest.json').is_file():
        return dest
    children = list(dest.iterdir())
    if len(children) != 1 or not children[0].is_dir():
        raise ValueError('更新包中未找到唯一的扩展根目录。')
    return children[0]


def sync(source, target):
    # 强制整包覆盖，同大小和时间戳的文件也重新写入。
    subprocess.run(['/usr/bin/rsync', '-aI', '--whole-file', '--delete',
                    *('--exclude=' + name for name in PROTECTED), '--', f'{source}/', f'{target}/'],
                   stdout=subprocess.DEVNULL, check=True)


def apply_package(root, package, backup):
    sync(root, backup)
    try:
        sync(package, root)
        host = package / 'updater/host-linux.py'
        if host.is_file():
            with tempfile.TemporaryDirectory(dir=HOST_DIR) as staging:
                staged = Path(staging) / host.name
                shutil.copyfile(host, staged)
                staged.chmod(0o700)
                staged.replace(HOST_DIR / host.name)
    except (OSError, subprocess.CalledProcessError) as exc:
        try:
            sync(backup, root)
        except (OSError, subprocess.CalledProcessError) as rollback_error:
            # 双重失败时保留旧文件，不随下载临时目录一起清理。
            recovery = Path(tempfile.mkdtemp(prefix='quiet-play-recovery-', dir=backup.parent.parent))
            backup.rename(recovery / 'backup')
            raise ValueError(f'自动恢复失败，请从 {recovery}/backup 恢复扩展。') from rollback_error
        raise ValueError('覆盖扩展失败，已恢复原版本。') from exc


def update(root, message):
    kind, ref = message.get('refType'), message.get('ref')
    url = download_url(kind, ref)
    with tempfile.TemporaryDirectory(prefix='quiet-play-update-') as tmp:
        work = Path(tmp)
        if root in work.parents:
            raise ValueError('请将系统临时目录设置在扩展目录之外。')
        archive = work / 'package.zip'
        download(url, archive)
        package = extract_package(archive, work / 'extract')
        new = read_manifest(package)
        expected = message.get('expectedVersion')
        if expected and expected != new['version'] and (kind == 'tag' or version_parts(new['version']) < version_parts(expected)):
            raise ValueError('更新包版本与检查结果不一致，请重新检查更新。')
        # 多个浏览器可绑定同一目录，覆盖及回滚期间只允许一个写入者。
        lock = os.open(root, os.O_DIRECTORY)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            old = read_manifest(root)
            if old['key'] != new['key']:
                raise ValueError('更新包公钥与当前扩展不一致。')
            if message.get('currentVersion') and message['currentVersion'] != old['version']:
                raise ValueError('磁盘版本与浏览器不一致，请重新加载扩展并核对助手绑定目录。')
            if version_parts(new['version']) <= version_parts(old['version']):
                raise ValueError('更新包版本不高于本地版本，请重新检查更新。')
            apply_package(root, package, work / 'backup')
        finally:
            os.close(lock)
    return dict(previousVersion=old['version'], version=new['version'], refType=kind, ref=ref)


def handle(message):
    root = Path((HOST_DIR / 'ext-dir.txt').read_text(encoding='utf-8'))
    if not root.is_absolute() or not root.is_dir() or root.resolve() != root or root in HOST_DIR.parents:
        raise ValueError('扩展目录无效或已移动，请在新目录重新安装助手。')
    current = read_manifest(root)
    if message.get('action') == 'ping':
        return dict(repo=REPO, extDir=str(root), installedVersion=current['version'])
    if message.get('action') == 'update':
        return update(root, message)
    raise ValueError('不支持的更新助手指令。')


def main():
    try:
        size, = struct.unpack('=I', sys.stdin.buffer.read(4))
        if not 2 <= size <= 1048576:
            raise ValueError('助手消息长度无效。')
        data = sys.stdin.buffer.read(size)
        if len(data) != size:
            raise ValueError('助手消息不完整。')
        result = dict(ok=True, platform='linux', hostVersion=HOST_VERSION, **handle(json.loads(data)))
    except (json.JSONDecodeError, struct.error, TypeError, AttributeError, UnicodeError):
        result = dict(ok=False, error='助手消息或扩展清单格式无效。')
    except ValueError as exc:
        result = dict(ok=False, error=str(exc))
    except zipfile.BadZipFile:
        result = dict(ok=False, error='更新压缩包损坏，请重新下载。')
    except (OSError, subprocess.CalledProcessError):
        result = dict(ok=False, error='助手读写失败，请检查目录权限、磁盘空间及是否有其他更新正在运行。')
    payload = json.dumps(result, ensure_ascii=False).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('=I', len(payload)) + payload)


if __name__ == '__main__':
    main()
