#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
base=Path('extension')
version=json.loads((base/'manifest.json').read_text())['version']
out=Path(f'ReadLeaf-v{version}-chrome.zip')
with ZipFile(out,'w',ZIP_DEFLATED,compresslevel=6) as z:
    for p in sorted(base.rglob('*')):
        if p.is_file(): z.write(p,p.relative_to(base))
with ZipFile(out) as z:
    assert 'manifest.json' in z.namelist()
    assert z.testzip() is None
    assert not any(n.endswith('.pem') or 'commerce-config' in n or n.startswith('merchant/') for n in z.namelist())
print(out.resolve())
PY
