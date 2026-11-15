import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('msi', Path(__file__).resolve().parents[1]/'scripts/prepare-msi-download.py')
msi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(msi)

class MsiDownloadTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for directory in ['src-tauri', 'site/updates', 'artifacts']:
            (self.root/directory).mkdir(parents=True)
        self.artifacts = self.root/'artifacts'
        self.private, public = self.root/'key', self.root/'pub'
        subprocess.run(['minisign','-G','-W','-s',str(self.private),'-p',str(public)],check=True,capture_output=True)
        (self.root/'package.json').write_text('{"version":"0.5.4"}')
        config = {'version':'0.5.4','plugins':{'updater':{'pubkey':base64.b64encode(public.read_bytes()).decode()}}}
        (self.root/'src-tauri/tauri.conf.json').write_text(json.dumps(config))
        source = Path(__file__).resolve().parents[1]/'site/platform.js'
        self.original = source.read_text()
        (self.root/'site/platform.js').write_text(self.original)
        for feed in ['current.json','latest.json']:
            (self.root/'site/updates'/feed).write_text('unchanged')
        self.payload = self.artifacts/'Clipbridge_0.5.4_x64.msi'
        self.payload.write_bytes(bytes.fromhex('d0cf11e0a1b11ae1')+b'fixture production MSI')
        self.info = {'productName':'Clipbridge','productionUpdaterEnabled':True,'version':'0.5.4','sha256':hashlib.sha256(self.payload.read_bytes()).hexdigest()}
        self.write_info()
        subprocess.run(['minisign','-S','-s',str(self.private),'-m',str(self.payload),'-t','version:0.5.4'],check=True,capture_output=True)
        Path(str(self.payload)+'.sig').write_bytes(base64.b64encode(Path(str(self.payload)+'.minisig').read_bytes()))
    def write_info(self):
        (self.artifacts/'preview-info.json').write_text(json.dumps(self.info))
    def test_zip_and_feed_preserve_mac_and_existing_updates(self):
        url = msi.prepare(self.artifacts,self.root)
        archive = self.root/'site'/url.split('.org/')[1]
        with zipfile.ZipFile(archive) as bundle:
            self.assertEqual(bundle.namelist(),[self.payload.name])
            self.assertEqual(bundle.read(self.payload.name),self.payload.read_bytes())
        source = (self.root/'site/platform.js').read_text()
        self.assertIn(url,source)
        self.assertEqual(source.split('  if (/Macintosh')[1],self.original.split('  if (/Macintosh')[1])
        for feed in ['current.json','latest.json']:
            self.assertEqual((self.root/'site/updates'/feed).read_text(),'unchanged')
        feed = json.loads((self.root/'site/updates/msi/current.json').read_text())
        self.assertEqual(feed['version'],'0.5.4')
        self.assertTrue(feed['platforms']['windows-x86_64']['url'].endswith('.msi'))
    def test_preview_rejected_without_publication(self):
        self.info['productName']='Clipbridge MSI Preview';self.write_info()
        with self.assertRaises(ValueError):msi.prepare(self.artifacts,self.root)
        self.assertEqual((self.root/'site/platform.js').read_text(),self.original)
        self.assertFalse((self.root/'site/downloads').exists())
    def test_tampered_signature_rejected_without_publication(self):
        self.payload.write_bytes(self.payload.read_bytes()+b'tampered')
        self.info['sha256']=hashlib.sha256(self.payload.read_bytes()).hexdigest();self.write_info()
        with self.assertRaises(subprocess.CalledProcessError):msi.prepare(self.artifacts,self.root)
        self.assertFalse((self.root/'site/downloads').exists())

if __name__ == '__main__':unittest.main()
