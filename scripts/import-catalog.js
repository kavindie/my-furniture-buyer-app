// One-off (but re-runnable) script: pulls the real product catalogue from
// the shared hackathon MongoDB database and replaces whatever is in our
// own products table with it. Run with: npm run import-catalog
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const db = require('../database/db');

const IMAGE_DIR = path.join(__dirname, '../public/product-images');

function extensionForMimeType(mimeType) {
  const map = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  return map[mimeType] || 'jpg';
}

// The source data's `image_url` field is misleadingly named — it's
// actually the image's raw bytes, base64-encoded, with the format given
// separately in `image_mime_type`. We decode it once here and save it as
// a real file, so pages just link to a small image URL like a normal
// catalogue would, instead of embedding megabytes of text in every page.
function saveImage(itemId, base64Data, mimeType) {
  const ext = extensionForMimeType(mimeType);
  const fileName = `${itemId}.${ext}`;
  fs.writeFileSync(path.join(IMAGE_DIR, fileName), Buffer.from(base64Data, 'base64'));
  return `/product-images/${fileName}`;
}

function describeProduct(doc) {
  const parts = [];
  if (doc.category) parts.push(doc.category);
  if (Array.isArray(doc.colours) && doc.colours.length) parts.push(doc.colours.join('/'));

  const dims = [];
  if (typeof doc.width === 'number') dims.push(`W${doc.width}`);
  if (typeof doc.depth === 'number') dims.push(`D${doc.depth}`);
  if (typeof doc.height === 'number') dims.push(`H${doc.height}`);
  if (dims.length) parts.push(`${dims.join(' x ')} cm`);

  return parts.length ? parts.join(' — ') : 'Furniture item.';
}

async function main() {
  const uri = process.env.CATALOG_MONGODB_URI;
  if (!uri) {
    throw new Error('Set CATALOG_MONGODB_URI in .env before running this script.');
  }

  fs.rmSync(IMAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(IMAGE_DIR, { recursive: true });

  const client = new MongoClient(uri);
  await client.connect();
  console.log('Connected to MongoDB.');

  const docs = await client.db().collection('catalog').find().toArray();
  console.log(`Fetched ${docs.length} documents.`);

  const products = [];
  let skipped = 0;

  for (const doc of docs) {
    if (!doc.product_name || typeof doc.price !== 'number') {
      skipped += 1;
      continue;
    }

    const imageUrl =
      doc.image_url && doc.image_mime_type
        ? saveImage(doc.item_id || doc._id, doc.image_url, doc.image_mime_type)
        : null;

    products.push({
      name: doc.product_name,
      description: describeProduct(doc),
      price: doc.price,
      image_url: imageUrl,
    });
  }

  if (skipped > 0) {
    console.log(`Skipped ${skipped} document(s) missing a name or price.`);
  }

  db.replaceAllProducts(products);
  console.log(`Saved ${products.length} products to the local database.`);

  await client.close();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Import failed:', err.message);
    process.exit(1);
  });
