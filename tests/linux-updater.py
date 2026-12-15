"""使用临时用户目录、扩展副本和本地 ZIP 测试 Linux 助手，不访问网络。"""
import json
import os
from pathlib import Path
import runpy
import shutil
import stat
import struct
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAME = 'com.quietplay.chrometools.updater'
ORIGIN = 'chrome-extension://didapcllkbckpgjeogbhnibhkfhaphdp/'


class LinuxUpdater(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.root = self.base / '中文 扩展'
        self.config = self.base / '配置'
        self.env = dict(os.environ, HOME=str(self.base), XDG_CONFIG_HOME=str(self.config),
                        CHROME_CONFIG_HOME='', XDG_DATA_HOME=str(self.base / '数据'))
        shutil.copytree(ROOT / 'updater', self.root / 'updater')
        self.manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
        self.manifest['version'] = '1.0.0'
        (self.root / 'manifest.json').write_text(json.dumps(self.manifest))
        self.script('安装')
        self.registration = self.config / 'chromium/NativeMessagingHosts' / (NAME + '.json')
        self.config_data = json.loads(self.registration.read_text(encoding='utf-8'))
        self.host = Path(self.config_data['path'])

    def script(self, action):
        return subprocess.check_output(['bash', str(self.root / f'updater/{action}更新助手-Linux.sh')],
                                       env=self.env, stderr=subprocess.STDOUT, timeout=15)

    def send(self, **message):
        data = json.dumps(message).encode()
        reply = subprocess.check_output([str(self.host), ORIGIN], input=struct.pack('=I', len(data)) + data,
                                        env=self.env, timeout=5)
        self.assertEqual(struct.unpack('=I', reply[:4])[0], len(reply) - 4)
        return json.loads(reply[4:])

    def test_registration(self):
        for browser in ['chromium', 'google-chrome', 'BraveSoftware/Brave-Browser', 'microsoft-edge', 'qaxbrowser']:
            path = self.config / browser / 'NativeMessagingHosts' / (NAME + '.json')
            self.assertEqual(json.loads(path.read_text(encoding='utf-8')), self.config_data)
        self.assertEqual(self.config_data['allowed_origins'], [ORIGIN])
        self.assertEqual(self.config_data['name'], NAME)
        self.assertEqual(self.config_data['type'], 'stdio')
        self.assertEqual(self.send(action='ping')['platform'], 'linux')
        for kind, ref in [('branch', 'main'), ('tag', '../dev'), ('tag', '..'), ('url', 'https://example.org/')]:
            self.assertIn('master', self.send(action='update', refType=kind, ref=ref)['error'])
        self.root = self.root.rename(self.base / '新 位置')
        self.assertFalse(self.send(action='ping')['ok'])
        self.script('安装')
        self.assertEqual(self.send(action='ping')['extDir'], str(self.root))
        (self.root / 'manifest.json').write_text(json.dumps(dict(self.manifest, key='')))
        with self.assertRaises(subprocess.CalledProcessError):
            self.script('安装')
        other = self.registration.with_name('other.json')
        other.write_text('{}')
        self.script('卸载')
        self.script('卸载')
        self.assertFalse(self.host.exists())
        self.assertFalse(self.registration.exists())
        self.assertTrue(other.exists())
        self.assertTrue((self.root / 'manifest.json').exists())

    def test_recovery_copy(self):
        host = runpy.run_path(str(self.host))
        work = self.base / '临时目录'
        work.mkdir()
        apply = host['apply_package']

        def fail_writes(source, target):
            if target == self.root:
                raise OSError('模拟目标目录无法写入')
            host['sync'](source, target)

        with patch.dict(apply.__globals__, sync=fail_writes), self.assertRaisesRegex(ValueError, '自动恢复失败'):
            apply(self.root, work / 'package', work / 'backup')
        recovery, = self.base.glob('quiet-play-recovery-*/backup')
        self.assertEqual((recovery / 'manifest.json').read_bytes(), (self.root / 'manifest.json').read_bytes())

    def test_update(self):
        host = runpy.run_path(str(self.host))
        self.assertEqual(host['download_url']('tag', 'v2.0.0'),
                         'https://codeload.github.com/lynchONE/chromeTools/zip/refs/tags/v2.0.0')
        archive = self.base / 'local.zip'
        link = zipfile.ZipInfo('link')
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for name in ['../bad', '/abs', 'top/../bad', 'top\\bad', 'top/.git/config', link]:
            with zipfile.ZipFile(archive, 'w') as package:
                package.writestr(name, 'bad')
            with self.assertRaises(ValueError):
                host['extract_package'](archive, self.base / 'out')
        (self.root / '.git').mkdir()
        (self.root / '.git/HEAD').write_text('keep')
        (self.root / 'old.js').write_text('old')
        message = dict(action='update', refType='branch', ref='master', expectedVersion='2.0.0')

        def download(url, target):
            self.assertIn(url, ['https://codeload.github.com/lynchONE/chromeTools/zip/refs/heads/master',
                                'https://codeload.github.com/lynchONE/chromeTools/zip/refs/tags/v1.9.9'])
            shutil.copyfile(archive, target)

        def build(key):
            with zipfile.ZipFile(archive, 'w') as package:
                package.writestr('top/manifest.json', json.dumps(dict(self.manifest, key=key, version='2.0.0')))
                package.writestr('top/new.js', 'new')
                package.write(self.host, 'top/updater/host-linux.py')

        def fail_after_sync(source, dest):
            host['sync'](source, dest)
            if source.name == 'top':
                raise OSError('模拟覆盖失败')

        handle = host['handle']
        with patch.dict(handle.__globals__, download=download):
            build('')
            with self.assertRaisesRegex(ValueError, '公钥'):
                handle(message)
            build(self.manifest['key'])
            for changed in [dict(expectedVersion='2.0.1'), dict(currentVersion='1.0.1'),
                            dict(refType='tag', ref='v1.9.9', expectedVersion='1.9.9')]:
                with self.assertRaisesRegex(ValueError, '不一致'):
                    handle(dict(message, **changed))
            self.assertEqual(host['version_parts']('1.2'), host['version_parts']('1.2.0.0'))
            with patch.dict(handle.__globals__, sync=fail_after_sync), self.assertRaisesRegex(ValueError, '已恢复'):
                handle(message)
            self.assertEqual((self.root / 'old.js').read_text(), 'old')
            self.assertFalse((self.root / 'new.js').exists())
            self.assertEqual(handle(dict(message, expectedVersion='1.9.9'))['version'], '2.0.0')
        self.assertEqual(self.send(action='ping')['installedVersion'], '2.0.0')
        self.assertFalse((self.root / 'old.js').exists())
        self.assertEqual((self.root / 'new.js').read_text(), 'new')
        self.assertEqual((self.root / '.git/HEAD').read_text(), 'keep')


if __name__ == '__main__':
    unittest.main()
