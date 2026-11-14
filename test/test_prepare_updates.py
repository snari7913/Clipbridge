import base64
import importlib.util
import io
import json
from pathlib import Path
import plistlib
import subprocess
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('prepare_updates', Path(__file__).resolve().parents[1] / 'scripts/prepare-updates.py')
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


class UpdaterPublicationTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='clipbridge-update-test-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.artifacts = self.root / 'artifacts'
        self.artifacts.mkdir()
        (self.root / 'src-tauri').mkdir()
        (self.root / 'site/updates').mkdir(parents=True)
        self.previous = '{"version":"0.3.2"}\n'
        (self.root / 'site/updates/latest.json').write_text(self.previous)
        (self.root / 'package.json').write_text('{"version":"0.4.0"}')
        self.public = self.root / 'test.pub'
        self.private = self.root / 'test.key'
        subprocess.run(['minisign', '-G', '-W', '-p', str(self.public), '-s', str(self.private)], check=True, capture_output=True)
        self.config = {'version': '0.4.0', 'plugins': {'updater': {
            'pubkey': base64.b64encode(self.public.read_bytes()).decode(),
            'endpoints': ['https://example.com/updates/latest.json'],
        }}}
        self.write_config()
        self.windows = self.artifacts / 'Clipbridge_0.4.0_x64-setup.exe'
        self.windows.write_bytes(b'MZ test fixture, not an executable')
        self.mac = self.artifacts / 'Clipbridge.app.tar.gz'
        info = plistlib.dumps({'CFBundleShortVersionString': '0.4.0'})
        with tarfile.open(self.mac, 'w:gz') as archive:
            entry = tarfile.TarInfo('Clipbridge.app/Contents/Info.plist')
            entry.size = len(info)
            archive.addfile(entry, io.BytesIO(info))
        for binary in (self.windows, self.mac):
            subprocess.run(['minisign', '-S', '-s', str(self.private), '-m', str(binary)], check=True, capture_output=True)
            signature = Path(str(binary) + '.minisig')
            Path(str(binary) + '.sig').write_bytes(base64.b64encode(signature.read_bytes()))

    def write_config(self):
        (self.root / 'src-tauri/tauri.conf.json').write_text(json.dumps(self.config))

    def assert_unpublished(self):
        self.assertEqual((self.root / 'site/updates/latest.json').read_text(), self.previous)
        self.assertFalse((self.root / 'site/updates/0.4.0').exists())

    def test_verified_pair_publishes_both_platforms(self):
        manifest = updater.prepare(self.artifacts, self.root)
        self.assertEqual(set(manifest['platforms']), {'windows-x86_64', 'darwin-aarch64'})
        self.assertEqual(manifest['version'], '0.4.0')
        for platform in manifest['platforms'].values():
            self.assertTrue(platform['url'].startswith('https://example.com/updates/0.4.0/'))
            self.assertTrue(base64.b64decode(platform['signature']).startswith(b'untrusted comment:'))

    def test_separate_public_version_is_rejected(self):
        (self.root / 'package.json').write_text('{"version":"0.4.0","releaseVersion":"0.3.3"}')
        with self.assertRaises(ValueError): updater.prepare(self.artifacts, self.root)
        self.assert_unpublished()

    def test_reused_version_preserves_older_signed_downloads(self):
        old = self.root / 'site/updates/0.4.0/Clipbridge_0.4.0_x64-setup.exe'
        old.parent.mkdir(); old.write_bytes(b'old published installer')
        manifest = updater.prepare(self.artifacts, self.root)
        self.assertEqual(old.read_bytes(), b'old published installer')
        url = manifest['platforms']['windows-x86_64']['url']
        self.assertRegex(url, r'/0\.4\.0/[0-9a-f]{12}/Clipbridge_0\.4\.0_x64-setup\.exe$')
        self.assertEqual(manifest['version'], '0.4.0')
        self.assertNotIn('display_version', manifest)
        self.assertEqual(updater.prepare(self.artifacts, self.root)['platforms']['windows-x86_64']['url'], url)

    def test_modern_publication_preserves_the_legacy_bridge(self):
        self.config['plugins']['updater']['endpoints']=['https://example.com/updates/current.json']
        self.write_config()
        manifest=updater.prepare(self.artifacts,self.root)
        self.assertEqual((self.root/'site/updates/latest.json').read_text(),self.previous)
        self.assertEqual(json.loads((self.root/'site/updates/current.json').read_text())['version'],manifest['version'])

    def test_strict_feed_rejects_a_signature_without_a_bound_version(self):
        self.config['plugins']['updater']['requireSignedVersion']=True
        self.write_config()
        with self.assertRaises(ValueError): updater.prepare(self.artifacts,self.root)
        self.assert_unpublished()

    def test_tampered_installer_never_changes_public_manifest(self):
        self.windows.write_bytes(self.windows.read_bytes() + b'tampered')
        with self.assertRaises(subprocess.CalledProcessError):
            updater.prepare(self.artifacts, self.root)
        self.assert_unpublished()

    def test_missing_platform_never_changes_public_manifest(self):
        self.mac.unlink()
        with self.assertRaises(ValueError):
            updater.prepare(self.artifacts, self.root)
        self.assert_unpublished()

    def test_different_signing_key_never_changes_public_manifest(self):
        other = self.root / 'other.pub'
        subprocess.run(['minisign', '-G', '-W', '-p', str(other), '-s', str(self.root / 'other.key')], check=True, capture_output=True)
        self.config['plugins']['updater']['pubkey'] = base64.b64encode(other.read_bytes()).decode()
        self.write_config()
        with self.assertRaises(subprocess.CalledProcessError):
            updater.prepare(self.artifacts, self.root)
        self.assert_unpublished()


if __name__ == '__main__':
    unittest.main()
