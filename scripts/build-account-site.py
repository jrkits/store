"""Build the public shop shell and authenticated account API as one Sites Worker."""
import base64
import json
import mimetypes
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
export = root / '.store-export'
catalog = json.loads((dist / 'catalog.json').read_text())
images = sorted('/' + p.relative_to(dist).as_posix() for p in (dist / 'assets').rglob('*') if p.is_file() and p.suffix != '.js')
files = {}
for p in sorted(dist.rglob('*')):
    if not p.is_file() or (p.relative_to(dist).parts[0] == 'assets' and p.suffix != '.js'):
        continue
    name = '/' + p.relative_to(dist).as_posix()
    binary = p.suffix in {'.part', '.zip'}
    mime = mimetypes.guess_type(p.name)[0] or 'application/octet-stream'
    content = base64.b64encode(p.read_bytes()).decode('ascii') if binary else p.read_text(encoding='utf-8')
    files[name] = [mime, content, binary]
data = {'publicFiles': files, 'publicImages': images,
        'productIds': [item['id'] for item in catalog['products']], 'kitSizes': catalog['sizes']}
with TemporaryDirectory(dir=root) as tmp:
    output = Path(tmp) / 'bundle'
    (output / 'server').mkdir(parents=True)
    (output / '.openai').mkdir()
    shutil.copy2(root / '.openai/hosting.json', output / '.openai/hosting.json')
    with (output / 'server/index.js').open('w', encoding='utf-8') as worker:
        for name, obj in data.items():
            expr = json.dumps(obj, ensure_ascii=True, separators=(',', ':'))
            if name != 'publicFiles':
                expr = 'new Set(' + expr + ')'
            worker.write(f'const {name} = {expr};\n')
        for module in ['accounts.mjs','serve.mjs']:
            source = (root / 'account-server' / module).read_text(encoding='utf-8')
            worker.write(source.replace('export async function serveAccount', 'async function serveAccount') + '\n')
    if export.exists():
        shutil.rmtree(export)
    dist.rename(export)
    output.rename(dist)
