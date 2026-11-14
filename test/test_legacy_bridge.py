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

spec=importlib.util.spec_from_file_location('legacy_bridge',Path(__file__).resolve().parents[1]/'scripts/prepare-legacy-bridge.py')
bridge=importlib.util.module_from_spec(spec);spec.loader.exec_module(bridge)

class LegacyBridgeTest(unittest.TestCase):
    def setUp(self):
        self.temporary=tempfile.TemporaryDirectory();self.addCleanup(self.temporary.cleanup);self.root=Path(self.temporary.name)
        (self.root/'src-tauri').mkdir();self.updates=self.root/'site/updates';(self.updates/'0.5.3').mkdir(parents=True)
        self.private=self.root/'key';self.public=self.root/'pub'
        subprocess.run(['minisign','-G','-W','-s',str(self.private),'-p',str(self.public)],check=True,capture_output=True)
        self.config={'version':'0.5.3','bundle':{'windows':{'allowDowngrades':True}},'plugins':{'updater':{'endpoints':['https://example.com/updates/current.json'],'pubkey':base64.b64encode(self.public.read_bytes()).decode(),'requireSignedVersion':True}}}
        (self.root/'package.json').write_text('{"version":"0.5.3"}');self.write_config()
        windows=self.updates/'0.5.3/Clipbridge_0.5.3_x64-setup.exe';windows.write_bytes(b'MZ actual 0.5.3 fixture')
        mac=self.updates/'0.5.3/Clipbridge-0.5.3-darwin-aarch64.app.tar.gz'
        info=plistlib.dumps({'CFBundleShortVersionString':'0.5.3'})
        with tarfile.open(mac,'w:gz') as archive:
            entry=tarfile.TarInfo('Clipbridge.app/Contents/Info.plist');entry.size=len(info);archive.addfile(entry,io.BytesIO(info))
        platforms={}
        for platform,path in [('windows-x86_64',windows),('darwin-aarch64',mac)]:
            self.sign(path,'0.5.3');platforms[platform]={'url':'https://example.com/updates/0.5.3/'+path.name,'signature':Path(str(path)+'.sig').read_text()}
        self.current={'version':'0.5.3','notes':'새 버전을 사용할 수 있습니다.','platforms':platforms}
        (self.updates/'current.json').write_text(json.dumps(self.current));self.previous='{"version":"0.5.20"}\n';(self.updates/'latest.json').write_text(self.previous)
    def write_config(self): (self.root/'src-tauri/tauri.conf.json').write_text(json.dumps(self.config))
    def sign(self,path,version='0.5.21-bridge.1'):
        subprocess.run(['minisign','-S','-s',str(self.private),'-m',str(path),'-t',f'timestamp:1\tfile:{path.name}\tversion:{version}'],check=True,capture_output=True)
        Path(str(path)+'.sig').write_bytes(base64.b64encode(Path(str(path)+'.minisig').read_bytes()))
    def test_old_clients_migrate_to_real_three_then_stop_checking_the_bridge(self):
        result=bridge.prepare(self.root,self.sign)
        self.assertGreater(tuple(map(int,result['version'].split('-')[0].split('.'))),(0,5,20))
        self.assertEqual(self.current['version'],'0.5.3')
        self.assertIn('0.5.3',result['notes'])
        self.assertEqual(json.loads((self.updates/'current.json').read_text()),self.current)
        for platform,entry in result['platforms'].items():
            copied=self.root/'site'/entry['url'].split('example.com/')[1]
            original=self.root/'site'/self.current['platforms'][platform]['url'].split('example.com/')[1]
            self.assertEqual(copied.read_bytes(),original.read_bytes())
            self.assertEqual(bridge.verified_signature(copied,Path(str(copied)+'.sig'),self.public.read_text().splitlines()[-1],'0.5.21-bridge.1'),entry['signature'])
            with self.assertRaises(ValueError): bridge.verified_signature(copied,Path(str(copied)+'.sig'),self.public.read_text().splitlines()[-1],'0.5.3')
            with self.assertRaises(ValueError): bridge.verified_signature(copied,Path(str(copied)+'.sig'),self.public.read_text().splitlines()[-1],'0.5.21')
        self.assertEqual(json.loads((self.root/'package.json').read_text())['version'],'0.5.3')
    def test_same_feed_is_rejected_to_prevent_endless_reinstallation(self):
        self.config['plugins']['updater']['endpoints']=['https://example.com/updates/latest.json'];self.write_config()
        with self.assertRaises(ValueError):bridge.prepare(self.root,self.sign)
        self.assertEqual((self.updates/'latest.json').read_text(),self.previous)
    def test_both_signatures_must_pass_before_the_legacy_feed_changes(self):
        calls=0
        def fail_second(path):
            nonlocal calls
            calls+=1
            if calls==2:raise RuntimeError('signer unavailable')
            self.sign(path)
        with self.assertRaises(RuntimeError):bridge.prepare(self.root,fail_second)
        self.assertEqual((self.updates/'latest.json').read_text(),self.previous)
        self.assertFalse((self.updates/'bridge').exists())
    def test_wrong_bound_version_is_rejected(self):
        with self.assertRaises(ValueError):bridge.prepare(self.root,lambda path:self.sign(path,'0.5.3'))
        self.assertEqual((self.updates/'latest.json').read_text(),self.previous)
    def test_tampered_source_is_rejected_before_resigning(self):
        source=self.updates/'0.5.3/Clipbridge_0.5.3_x64-setup.exe';source.write_bytes(source.read_bytes()+b'tampered')
        with self.assertRaises(subprocess.CalledProcessError):bridge.prepare(self.root,self.sign)
        self.assertEqual((self.updates/'latest.json').read_text(),self.previous)

if __name__=='__main__':unittest.main()
