"""Keep the editable storefront download within the host's per-file size limit."""
import json
from pathlib import Path
from struct import unpack
from zipfile import ZIP_STORED, ZipFile

downloads = Path(__file__).resolve().parents[1] / 'dist' / 'downloads'
archive = downloads / 'JR-Kits-Storefront.zip'
part_size = 20 * 1024 * 1024
if archive.is_file() and archive.stat().st_size > 25 * 1024 * 1024:
    # Large stored ZIP members have the exact bytes of their live images.
    # Reuse them so the deployment only needs one copy of those assets.
    parts = []
    packed = bytearray()
    pack_number = 1

    def pack_url():
        return f'/downloads/jr-kits-{pack_number:02d}.part'

    def flush_pack():
        global pack_number
        if packed:
            (downloads / Path(pack_url()).name).write_bytes(packed)
            packed.clear()
            pack_number += 1

    def copy_span(source, length):
        while length:
            count = min(length, part_size - len(packed))
            start = len(packed)
            data = source.read(count)
            if len(data) != count:
                raise ValueError('Unexpected end of ZIP.')
            packed.extend(data)
            parts.append([pack_url(), start, len(packed)])
            length -= count
            if len(packed) == part_size:
                flush_pack()

    with ZipFile(archive) as listing, archive.open('rb') as source:
        for item in sorted(listing.infolist(), key=lambda entry: entry.header_offset):
            if (item.compress_type != ZIP_STORED
                    or not item.filename.startswith('JR-Kits/assets/')):
                continue
            cursor = source.tell()
            source.seek(item.header_offset + 26)
            name_len, extra_len = unpack('<HH', source.read(4))
            body_start = item.header_offset + 30 + name_len + extra_len
            source.seek(cursor)
            copy_span(source, body_start - cursor)
            parts.append(['/' + item.filename.removeprefix('JR-Kits/'), 0, item.file_size])
            source.seek(item.file_size, 1)
        copy_span(source, archive.stat().st_size - source.tell())
        flush_pack()
    page = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Download JR Kits storefront</title>
<style>body{font:1rem system-ui;color:#152a23;margin:12vh auto;max-width:34rem;padding:0 1.25rem}button{background:#163d2e;color:white;padding:.85rem 1rem;font:inherit;border:0;border-radius:.3rem;cursor:pointer}button:disabled{opacity:.65}</style>
<h1>JR Kits storefront</h1><p>Download your editable website and its photos in one ZIP.</p>
<button id="download">Download website ZIP</button><p id="status" role="status"></p>
<script>
const parts = PARTS;
const button = document.getElementById('download');
const statusLine = document.getElementById('status');
button.onclick = async () => {
  button.disabled = true;
  try {
    const urls = [...new Set(parts.map(([url]) => url))];
    const files = new Map();
    let next = 0;
    async function loadFiles() {
      while (next < urls.length) {
        const url = urls[next++];
        const response = await fetch(url);
        if (!response.ok) throw new Error('Download interrupted');
        files.set(url, await response.blob());
        statusLine.textContent = 'Preparing download… ' + Math.round(100 * files.size / urls.length) + '%';
      }
    }
    await Promise.all(Array.from({length: 6}, loadFiles));
    const blobs = parts.map(([url, start, end]) => {
      const file = files.get(url);
      if (file.size < end) throw new Error('Incomplete download');
      return file.slice(start, end);
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(blobs, {type: 'application/zip'}));
    link.download = 'JR-Kits-Storefront.zip';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    statusLine.textContent = 'Your ZIP is ready.';
  } catch {
    statusLine.textContent = 'The download was interrupted. Please try again.';
  } finally {
    button.disabled = false;
  }
};
</script></html>""".replace('PARTS', json.dumps(parts))
    archive.unlink()
    archive.mkdir()
    (archive / 'index.html').write_text(page, encoding='utf-8')
    (downloads / 'index.html').write_text(page, encoding='utf-8')
