"""Re-sign actual 0.5.3 for legacy clients, without changing its app version.

The old clients compare latest.json against 0.5.20. The bridge is signed for
protocol 0.5.21-bridge.1 and installs the real 0.5.3 app, which reads current.json instead.
"""
import base64
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit

BRIDGE_VERSION = '0.5.21-bridge.1'
TARGET_VERSION = '0.5.3'


def verified_signature(binary, signature, public_key, version):
    raw = signature.read_bytes().strip()
    decoded = raw if raw.startswith(b'untrusted comment:') else base64.b64decode(raw, validate=True)
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / 'signature'
        path.write_bytes(decoded)
        subprocess.run(['minisign', '-Vm', str(binary), '-x', str(path), '-P', public_key], check=True, capture_output=True)
    trusted = next((line.removeprefix('trusted comment: ') for line in decoded.decode().splitlines() if line.startswith('trusted comment: ')), '')
    signed_version = next((part.removeprefix('version:') for part in trusted.split('\t') if part.startswith('version:')), None)
    if signed_version != version:
        raise ValueError('Signature is not bound to the announced version')
    return base64.b64encode(decoded).decode()


def prepare(root, signer=None):
    root = Path(root)
    config = json.loads((root / 'src-tauri/tauri.conf.json').read_text())
    endpoint = urlsplit(config['plugins']['updater']['endpoints'][0])
    if endpoint.scheme != 'https' or endpoint.path != '/updates/current.json':
        raise ValueError('Bridge target must use the modern feed to prevent update loops')
    if config['version'] != TARGET_VERSION or json.loads((root / 'package.json').read_text())['version'] != TARGET_VERSION:
        raise ValueError('This bridge only migrates to actual 0.5.3')
    if config.get('bundle', {}).get('windows', {}).get('allowDowngrades') is not True:
        raise ValueError('The Windows installer must accept the legacy higher version')
    public_key = base64.b64decode(config['plugins']['updater']['pubkey'], validate=True).decode().splitlines()[-1]
    current = json.loads((root / 'site/updates/current.json').read_text())
    if current['version'] != TARGET_VERSION or set(current['platforms']) != {'windows-x86_64', 'darwin-aarch64'}:
        raise ValueError('Both actual 0.5.3 platform packages are required')
    binaries = {}
    for platform, entry in current['platforms'].items():
        url = urlsplit(entry['url'])
        binary = (root / 'site' / url.path.lstrip('/')).resolve()
        if url.scheme != 'https' or url.netloc != endpoint.netloc or not binary.is_relative_to((root / 'site/updates').resolve()):
            raise ValueError('Bridge source must be a verified download on this site')
        with tempfile.TemporaryDirectory() as folder:
            signature = Path(folder) / 'signature'
            signature.write_text(entry['signature'])
            verified_signature(binary, signature, public_key, TARGET_VERSION)
        binaries[platform] = binary
    if signer is None:
        def signer(path):
            subprocess.run([str(root / 'node_modules/.bin/tauri'), 'signer', 'sign', '--app-version', BRIDGE_VERSION, str(path)], check=True, capture_output=True)
    signatures = {}
    with tempfile.TemporaryDirectory(prefix='clipbridge-bridge-') as folder:
        temporary = Path(folder)
        for platform, binary in binaries.items():
            target = temporary / binary.name
            shutil.copyfile(binary, target)
            signer(target)
            signatures[platform] = verified_signature(target, Path(str(target) + '.sig'), public_key, BRIDGE_VERSION)
        # Publish nothing unless both re-signed copies passed the installed key.
        digest = hashlib.sha256(b''.join(hashlib.sha256(binaries[key].read_bytes()).digest() for key in sorted(binaries))).hexdigest()[:12]
        relative = Path('bridge') / BRIDGE_VERSION / digest
        destination = root / 'site/updates' / relative
        destination.mkdir(parents=True, exist_ok=True)
        platforms = {}
        base = f'{endpoint.scheme}://{endpoint.netloc}/updates'
        for platform, binary in binaries.items():
            shutil.copyfile(temporary / binary.name, destination / binary.name)
            (destination / (binary.name + '.sig')).write_text(signatures[platform] + '\n')
            platforms[platform] = {'url': f'{base}/{relative.as_posix()}/{binary.name}', 'signature': signatures[platform]}
        manifest = {'version': BRIDGE_VERSION, 'notes': f'Clipbridge {TARGET_VERSION}을 자동으로 설치합니다.', 'pub_date': datetime.now(timezone.utc).isoformat(), 'platforms': platforms}
        (root / 'site/updates/latest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    return manifest


if __name__ == '__main__':
    result = prepare(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1])
    print(f'Legacy bridge {result["version"]} verified for both platforms; actual app stays {TARGET_VERSION}.')
