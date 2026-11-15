"""Publish a verified production MSI inside a ZIP; leave all Mac/EXE feeds alone."""
import base64
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import sys
import zipfile

spec=importlib.util.spec_from_file_location('bridge_signature',Path(__file__).with_name('prepare-legacy-bridge.py'))
signatures=importlib.util.module_from_spec(spec);spec.loader.exec_module(signatures)

def prepare(artifacts,root):
    artifacts,root=Path(artifacts),Path(root)
    version=json.loads((root/'package.json').read_text())['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+',version):raise ValueError('Invalid version')
    candidates=list(artifacts.rglob(f'Clipbridge_{version}_x64.msi'))
    if len(candidates)!=1:raise ValueError('One production MSI is required')
    msi=candidates[0];info=json.loads((msi.parent/'preview-info.json').read_text(encoding='utf-8-sig'))
    if info['productName']!='Clipbridge' or info['productionUpdaterEnabled'] is not True or info['version'] not in [version,version+'.0']:raise ValueError('Only the real updater-enabled app can be the main download')
    if msi.read_bytes()[:8]!=bytes.fromhex('d0cf11e0a1b11ae1'):raise ValueError('Not an MSI package')
    digest=hashlib.sha256(msi.read_bytes()).hexdigest()
    if digest!=info['sha256']:raise ValueError('MSI metadata hash mismatch')
    config=json.loads((root/'src-tauri/tauri.conf.json').read_text())
    if config['version']!=version:raise ValueError('App version mismatch')
    key=base64.b64decode(config['plugins']['updater']['pubkey']).decode().splitlines()[-1]
    signature=signatures.verified_signature(msi,Path(str(msi)+'.sig'),key,version)
    script=root/'site/platform.js';source=script.read_text()
    pattern=r"(if \(/Windows/i\.test\(ua\)\) \{\s*setDownload\(\{\s*href: )'[^']+'"
    if len(re.findall(pattern,source))!=1:raise ValueError('Windows download block is missing')
    relative=Path('downloads/windows')/version/digest[:12];destination=root/'site'/relative
    destination.mkdir(parents=True,exist_ok=True);shutil.copyfile(msi,destination/msi.name)
    archive=destination/f'Clipbridge_{version}_x64.zip'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=9)as bundle:bundle.write(msi,arcname=msi.name)
    (destination/(msi.name+'.sig')).write_text(signature+'\n')
    origin='https://clipbridge.duckdns.org'
    zip_url=f'{origin}/{relative.as_posix()}/{archive.name}'
    source=re.sub(pattern,lambda match:match[1]+repr(zip_url),source,count=1)
    # Change only Windows helper copy; the macOS block is byte-for-byte preserved.
    a=source.index('  if (/Windows/i.test(ua))');b=source.index('  if (/Macintosh',a)
    block=source[a:b];block=re.sub(r"details: '[^']*'",f"details: 'Windows 10/11 64비트 · MSI ZIP · 베타 {version}'",block)
    block=re.sub(r"help: '[^']*'","help: 'ZIP 압축을 푼 뒤 MSI 파일을 실행해 주세요. Windows 보안 안내가 표시될 수 있습니다.'",block)
    script.write_text(source[:a]+block+source[b:])
    feed={'version':version,'notes':'새 버전을 사용할 수 있습니다.','pub_date':datetime.now(timezone.utc).isoformat(),'platforms':{'windows-x86_64':{'url':f'{origin}/{relative.as_posix()}/{msi.name}','signature':signature}}}
    path=root/'site/updates/msi/current.json';path.parent.mkdir(parents=True,exist_ok=True);path.write_text(json.dumps(feed,ensure_ascii=False,indent=2)+'\n')
    return zip_url

if __name__=='__main__':print('Windows main download:',prepare(sys.argv[1],sys.argv[2]if len(sys.argv)>2 else Path(__file__).resolve().parents[1]))
