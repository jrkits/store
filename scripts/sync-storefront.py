"""Sync the published JR Kits export and update its existing Meta feed."""
import argparse
import csv
import filecmp
import json
import re
import shutil
import tempfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote
from urllib.request import urlopen
from zipfile import ZipFile

from PIL import Image, ImageOps

SHOP = "https://jr-kits-dar-matchday.lovelyaura32.chatgpt.site"
PUBLIC = "https://jrkits.github.io/store/"
FEED = "meta-catalog-feed.csv"
WEB = {"index.html", "catalog.json", "store.js", "store.css", "wardrobe.js", "wardrobe.css",
       "offline.js", "launch.js", "kit-mark.svg"}
STANDARD_CATEGORY = "Apparel & Accessories > Clothing > Activewear > Sports Jerseys"


def download(target):
    base = SHOP + "/downloads/"
    with urlopen(base + "JR-Kits-Storefront.zip/", timeout=120) as response:
        first = response.read(4)
        if first == b"PK\x03\x04":
            with target.open("wb") as out:
                out.write(first)
                shutil.copyfileobj(response, out)
            return
        page = (first + response.read(200000)).decode()
    match = re.search(r"const\s+parts\s*=\s*(\[[^\]]+\])", page)
    if not match:
        raise ValueError("The published download has no ZIP part list.")
    parts = json.loads(match[1])
    if not parts or parts != [f"jr-kits-{i:02}.part" for i in range(1, len(parts)+1)]:
        raise ValueError("Invalid ZIP part list.")
    with target.open("wb") as out:
        for name in parts:
            with urlopen(base + name, timeout=120) as stream:
                shutil.copyfileobj(stream, out)


def unpack(archive, stage):
    with ZipFile(archive) as z:
        for item in z.infolist():
            path = PurePosixPath(item.filename)
            if item.is_dir() or path.parts[:1] != ("JR-Kits",):
                continue
            tail = path.relative_to("JR-Kits")
            if str(tail) not in WEB and tail.parts[:1] != ("assets",):
                continue
            if ".." in tail.parts or "\\" in str(tail) or tail.is_absolute():
                raise ValueError("Invalid path in website ZIP.")
            out = stage / tail
            out.parent.mkdir(parents=True, exist_ok=True)
            with z.open(item) as src, out.open("wb") as dst:
                shutil.copyfileobj(src, dst)
    if not all((stage / name).is_file() for name in WEB):
        raise ValueError("Incomplete website export.")


def indexed(catalog):
    items = catalog["products"]
    result = {p["id"]: p for p in items}
    if not items or len(items) != len(result):
        raise ValueError("Empty catalogue or duplicate product ID.")
    return result


def image_link(root, product, key):
    asset = PurePosixPath(product[key].lstrip("/"))
    if asset.parts[:1] != ("assets",) or ".." in asset.parts:
        raise ValueError("Invalid product image path.")
    target = Path("meta-images") / asset.relative_to("assets").with_suffix(".jpg")
    dest = root / target
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(root / asset) as original:
        im = ImageOps.exif_transpose(original).convert("RGBA")
        rgb = Image.new("RGB", im.size, "white")
        rgb.paste(im, mask=im.getchannel("A"))
        rgb.save(dest, quality=92, optimize=True)
    return PUBLIC + quote(target.as_posix(), safe="/")


def update_feed(root, before, after, changed):
    with (root / FEED).open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        columns = reader.fieldnames
        previous = list(reader)
    saved = {r["id"]: r for r in previous}
    assert len(saved) == len(previous)
    result = []
    for sku, kit in after.items():
        old = before.get(sku, {})
        prior = saved.get(sku)
        # Honour exclusions and custom feed prices already set by the store owner.
        price = kit.get("price")
        if prior is None and old and (old.get("price") or not price):
            continue
        if not prior and (not price or not kit.get("image")):
            continue
        row = dict(prior or {})
        if not prior:
            row.update(id=sku, condition="new", brand="JR Kits", google_product_category=STANDARD_CATEGORY,
                       link=PUBLIC + "?kit=" + quote(sku, safe=""))
        if not prior or any(old.get(k) != kit.get(k) for k in ("club", "subtitle", "category", "type", "side")):
            row["title"] = kit["club"] + " " + kit["subtitle"]
            row["description"] = f"{row['title']} ({kit['type']}). Order from JR Kits on WhatsApp for delivery in Dar es Salaam."
            row["internal_label"] = str(list(dict.fromkeys(filter(None, [kit["club"], kit.get("category"), kit.get("side"), kit["type"]]))))
        if price and (not prior or price != old.get("price")):
            row["price"] = str(price) + " TZS"
        if not prior or old.get("stock") != kit.get("stock"):
            # Follow the existing feed's policy for check-on-WhatsApp stock.
            row["availability"] = "out of stock" if kit.get("stock") == "out" else "in stock"
        for field, col in [("image", "image_link"), ("backImage", "additional_image_link")]:
            src = kit.get(field)
            if not src:
                if not prior or old.get(field):
                    row[col] = ""
                continue
            if not prior or old.get(field) != src or src.lstrip("/") in changed:
                row[col] = image_link(root, kit, field)
        result.append(row)
    if result != previous:
        with (root / FEED).open("w", newline="", encoding="utf-8") as file:
            writer = csv.DictWriter(file, fieldnames=columns, lineterminator="\n")
            writer.writeheader()
            writer.writerows(result)
    print(f"{len(after)} website products, {len(result)} feed products.")


def sync(root, archive, stage):
    unpack(archive, stage)
    before = indexed(json.loads((root/"catalog.json").read_text()))
    after = indexed(json.loads((stage/"catalog.json").read_text()))
    changed = set()
    for source in stage.rglob("*"):
        if not source.is_file():
            continue
        rel = source.relative_to(stage)
        target = root / rel
        if target.is_file() and filecmp.cmp(source, target, shallow=False):
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        changed.add(rel.as_posix())
    update_feed(root, before, after, changed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--zip", type=Path, help="Use a downloaded JR Kits website ZIP")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        archive = args.zip or tmp/"shop.zip"
        if not args.zip:
            download(archive)
        sync(Path(__file__).resolve().parents[1], archive, tmp/"stage")
