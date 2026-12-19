"""Check an unsigned Windows build from the project root without running the installers."""

import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def extract_msi(msi, version):
    cache = Path(os.environ['LOCALAPPDATA']) / 'tauri'
    dark = next(cache.glob('WixTools-3.*/dark.exe'), None) or shutil.which('dark.exe')
    require(dark, 'WiX 3 dark.exe missing from PATH and the Tauri cache')
    with tempfile.TemporaryDirectory() as temp:
        output = Path(temp) / 'package.wxs'
        subprocess.run([dark, '-nologo', '-sui', '-x', temp, msi, '-o', output], check=True)
        product = ET.parse(output).find('{*}Product')
        require(product is not None and product.get('Version') == version, 'Unexpected MSI version')
        package = product.find('{*}Package')
        require(package is not None and package.get('Platform') == 'x64', 'Expected an x64 MSI')
        files = product.findall(".//{*}File[@Name='tarkov-pve-pilot.exe']")
        require(len(files) == 1 and files[0].get('Id') == 'Path', 'Unexpected MSI application entry')
        return (Path(temp) / 'File' / 'Path').read_bytes()


def extract_nsis(setup):
    seven_zip = shutil.which('7z.exe') or Path(os.environ['ProgramFiles']) / '7-Zip' / '7z.exe'
    require(Path(seven_zip).is_file(), '7-Zip missing from PATH and Program Files')
    return subprocess.check_output([seven_zip, 'e', '-so', setup, 'tarkov-pve-pilot.exe'])


def main():
    native = Path('src-tauri')
    config = json.loads((native / 'tauri.conf.json').read_text(encoding='utf-8'))
    version = config['version']
    prefix = f"{config['productName']}_{version}_x64"
    release = Path(os.environ.get('CARGO_TARGET_DIR', native / 'target')).resolve() / 'release'
    exe = (release / 'tarkov-pve-pilot.exe').read_bytes()
    require(len(exe) >= 64 and exe.startswith(b'MZ'), 'Invalid application executable')
    pe = struct.unpack_from('<I', exe, 60)[0]
    require(exe[pe:pe + 6] == b'PE\0\0\x64\x86', 'Expected an x64 application')
    # The pre-fix executable imports CoIncrementMTAUsage too, but lacks the matching release.
    require(b'CoDecrementMTAUsage' in exe, 'Missing the Windows OCR lifetime fix')

    # Cargo can reuse the other RC's library when two source trees share a target directory.
    assets = [p for p in Path('dist/assets').glob('*') if p.suffix in ('.js', '.css')]
    require(any(p.match('main-*.js') for p in assets), 'Build the frontend first')
    for path in assets:
        require(path.name.encode() in exe, f'EXE missing frontend asset {path.name}')
    for source, marker in [('src/lib.rs', b'select_quest_profile'),
                           ('crates/pilot-core/src/storage.rs', b'quest_profile.json')]:
        require((marker in (native / source).read_bytes()) == (marker in exe),
                f'Native code differs from {source}. Check CARGO_TARGET_DIR')
    print(f'OK  EXE {version} x64, OCR, {len(assets)} JS/CSS assets and profile commands', flush=True)

    # Tauri changes exactly one three-byte field when it embeds the portable EXE.
    tag = b'__TAURI_BUNDLE_TYPE_VAR_'
    require(exe.count(tag + b'UNK') == 1, 'Missing or ambiguous portable Tauri marker')
    msi = release / 'bundle' / 'msi' / f'{prefix}_en-US.msi'
    nsis = release / 'bundle' / 'nsis' / f'{prefix}-setup.exe'
    require(extract_msi(msi, config['bundle'].get('windows', {}).get('wix', {}).get('version', version)) == exe.replace(tag + b'UNK', tag + b'MSI'), 'MSI payload differs')
    print(f'OK  {msi.name}')
    require(extract_nsis(nsis) == exe.replace(tag + b'UNK', tag + b'NSS'), 'NSIS payload differs')
    print(f'OK  {nsis.name}')


if __name__ == '__main__':
    main()
