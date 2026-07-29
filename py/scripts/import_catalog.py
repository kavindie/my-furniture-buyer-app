"""One-off (but re-runnable) script: pulls product images from the shared
hackathon MongoDB database into the Flask static folder. Run with:

    python scripts/import_catalog.py

(An earlier version of this script also synced a local products table;
that table is gone now that the app reads the catalogue from the real
furniture shop API instead, so this script's only job left is images.)
"""
import base64
import os
import shutil
from pathlib import Path

from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv(Path(__file__).parent.parent.parent / ".env")

IMAGE_DIR = Path(__file__).parent.parent / "static" / "product-images"

EXTENSION_BY_MIME_TYPE = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
}


def extension_for_mime_type(mime_type):
    return EXTENSION_BY_MIME_TYPE.get(mime_type, "jpg")


# The source data's `image_url` field is misleadingly named — it's
# actually the image's raw bytes, base64-encoded, with the format given
# separately in `image_mime_type`. We decode it once here and save it as
# a real file, so pages just link to a small image URL like a normal
# catalogue would, instead of embedding megabytes of text in every page.
def save_image(item_id, base64_data, mime_type):
    ext = extension_for_mime_type(mime_type)
    file_name = f"{item_id}.{ext}"
    (IMAGE_DIR / file_name).write_bytes(base64.b64decode(base64_data))


def main():
    uri = os.environ.get("CATALOG_MONGODB_URI")
    if not uri:
        raise SystemExit("Set CATALOG_MONGODB_URI in .env before running this script.")

    shutil.rmtree(IMAGE_DIR, ignore_errors=True)
    IMAGE_DIR.mkdir(parents=True, exist_ok=True)

    client = MongoClient(uri)
    print("Connected to MongoDB.")

    docs = list(client["catalog"].catalog.find())
    print(f"Fetched {len(docs)} documents.")

    saved = 0
    skipped = 0
    for doc in docs:
        if not doc.get("image_url") or not doc.get("image_mime_type"):
            skipped += 1
            continue
        item_id = doc.get("item_id") or str(doc["_id"])
        save_image(item_id, doc["image_url"], doc["image_mime_type"])
        saved += 1

    if skipped:
        print(f"Skipped {skipped} document(s) with no image.")
    print(f"Saved {saved} product images to {IMAGE_DIR}.")

    client.close()


if __name__ == "__main__":
    main()
