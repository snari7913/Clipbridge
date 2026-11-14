"""Verify updater artifacts with the existing trust key before publishing."""
import base64
from datetime import datetime, timezone
import json
import hashlib
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from urllib.parse import urlsplit


def prepare(artifacts, root):
    artifacts, root = Path(artifacts), Path(root)
    package = json.loads((root / 'package.json').read_text())
    version = package['version']
    if 'releaseVersion' in package:
        raise ValueError('Use one version for the app, updater and public labels')
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Invalid release version')
    config = json.loads((root / 'src-tauri/tauri.conf.json').read_text())
    if config['version'] != version:
        raise ValueError('App and package versions differ')
    updater = config['plugins']['updater']
    public_key = base64.b64decode(updater['pubkey'], validate=True).decode().splitlines()[-1]
    endpoint = urlsplit(updater['endpoints'][0])
    if endpoint.scheme != 'https' or not endpoint.hostname:
        raise ValueError('Updater endpoint must use HTTPS')
    base_url = f'{endpoint.scheme}://{endpoint.netloc}{endpoint.path.rsplit("/", 1)[0]}'
    choices = {
        'windows-x86_64': list(artifacts.rglob(f'*{version}*x64*setup.exe')),
        'darwin-aarch64': list(artifacts.rglob('*.app.tar.gz')),
    }
    if any(len(paths) != 1 for paths in choices.values()):
        raise ValueError('Exactly one Windows installer and one macOS updater archive are required')
    binaries = {platform: paths[0] for platform, paths in choices.items()}
    with tarfile.open(binaries['darwin-aarch64'], 'r:gz') as archive:
        entries = [entry for entry in archive.getmembers() if entry.name.endswith('.app/Contents/Info.plist')]
        if len(entries) != 1:
            raise ValueError('macOS app metadata is missing or ambiguous')
        info = plistlib.loads(archive.extractfile(entries[0]).read())
        if info.get('CFBundleShortVersionString') != version:
            raise ValueError('macOS updater version differs from the release version')
    signatures = {}
    with tempfile.TemporaryDirectory(prefix='clipbridge-signature-') as temporary:
        for platform, binary in binaries.items():
            raw = Path(str(binary) + '.sig').read_bytes().strip()
            decoded = raw if raw.startswith(b'untrusted comment:') else base64.b64decode(raw, validate=True)
            signature = Path(temporary) / f'{platform}.sig'
            signature.write_bytes(decoded)
            subprocess.run(['minisign', '-Vm', str(binary), '-x', str(signature), '-P', public_key], check=True)
            if updater.get('requireSignedVersion'):
                trusted = next((line.removeprefix('trusted comment: ') for line in decoded.decode().splitlines() if line.startswith('trusted comment: ')), '')
                bound = next((part.removeprefix('version:') for part in trusted.split('\t') if part.startswith('version:')), None)
                if bound != version:
                    raise ValueError('Signature version does not match the app release')
            signatures[platform] = base64.b64encode(decoded).decode()
    # Do not alter the public manifest or copy downloads until BOTH signatures
    # have verified against the key already trusted by installed clients.
    names = {
        'windows-x86_64': f'Clipbridge_{version}_x64-setup.exe',
        'darwin-aarch64': f'Clipbridge-{version}-darwin-aarch64.app.tar.gz',
    }
    relative = Path(version)
    destination = root / 'site/updates' / relative
    # Preserve signed downloads from earlier releases with the same version.
    if any((destination / names[key]).exists() and (destination / names[key]).read_bytes() != binary.read_bytes() for key, binary in binaries.items()):
        digest = hashlib.sha256(b''.join(hashlib.sha256(binaries[key].read_bytes()).digest() for key in sorted(binaries))).hexdigest()[:12]
        relative /= digest
        destination = root / 'site/updates' / relative
    destination.mkdir(parents=True, exist_ok=True)
    platforms = {}
    for platform, binary in binaries.items():
        name = names[platform]
        shutil.copyfile(binary, destination / name)
        (destination / (name + '.sig')).write_text(signatures[platform] + '\n')
        platforms[platform] = {'url': f'{base_url}/{relative.as_posix()}/{name}', 'signature': signatures[platform]}
    manifest = {
        'version': version,
        'notes': (root / 'site/updates/notes.txt').read_text().strip() if (root / 'site/updates/notes.txt').exists() else 'Clipbridge 새 버전 업데이트',
        'pub_date': datetime.now(timezone.utc).isoformat(),
        'platforms': platforms,
    }
    manifest_path = root / 'site' / endpoint.path.lstrip('/')
    if manifest_path.resolve().parent != (root / 'site/updates').resolve():
        raise ValueError('The update feed must be directly under site/updates')
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    platform_script = root / 'site/platform.js'
    if platform_script.exists():
        source = platform_script.read_text()
        source = re.sub(r"href: '[^']*Clipbridge_[^']*x64-setup\.exe'", f"href: '{platforms['windows-x86_64']['url']}'", source)
        source = re.sub(r"href: '[^']*(?:darwin-aarch64\.app\.tar\.gz|aarch64\.dmg)'", f"href: '{platforms['darwin-aarch64']['url']}'", source)
        source = re.sub(r'베타 \d+\.\d+\.\d+(?:\.\d+)?', f'베타 {version}', source)
        platform_script.write_text(source)
    index = root / 'site/index.html'
    if index.exists():
        source = index.read_text()
        source = re.sub(r'href="[^"]*Clipbridge[^\"]*(?:darwin-aarch64\.app\.tar\.gz|aarch64\.dmg)"', f'href="{platforms["darwin-aarch64"]["url"]}"', source)
        source = re.sub(r'Apple Silicon · 베타 \d+\.\d+\.\d+(?:\.\d+)?', f'Apple Silicon · 베타 {version}', source)
        index.write_text(source)
    return manifest


if __name__ == '__main__':
    manifest = prepare(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else Path(__file__).resolve().parents[1])
    print(f'Verified {manifest["version"]} updater packages for both platforms; manifest prepared.')
