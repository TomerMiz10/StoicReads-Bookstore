// Fill in missing book covers.
//
//   node server/scripts/backfillCovers.js            dry run: shows what it would write
//   node server/scripts/backfillCovers.js --apply    writes the covers to MongoDB
//   node server/scripts/backfillCovers.js --force    re-check every book, even ones with a real cover
//
// Targets books whose cover is missing, empty, or one of Google's grey
// "image not available" placeholders (Google serves those with a 200, so a
// URL that "works" can still be an empty cover).
//
// Lookup order for each book:
//   1. Google Books results, first one whose image is a real cover
//   2. Open Library covers (no key needed)
// Books with no match are listed at the end and left untouched.

const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const mongoose = require('mongoose');

process.loadEnvFile(path.join(__dirname, '../../.env'));
const Book = require('../models/Book');

const apply = process.argv.includes('--apply');
const force = process.argv.includes('--force');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toHttps = (url) => url.replace(/^http:\/\//, 'https://');

// SHA-1 of Google's "image not available" PNG, one per zoom level.
const GOOGLE_PLACEHOLDERS = new Set([
    'bc6a3a797b93ed6aa75aa73b206e1582bbd9496d', // zoom=2
    'db8bbaac07040fbc8ed39740422d3bcef0f16b82', // zoom=1
]);

// True when the URL serves an actual image that is not a known placeholder.
async function isRealCover(url) {
    try {
        const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
        if (!String(res.headers['content-type']).startsWith('image/')) return false;
        if (res.data.length < 2000) return false;
        const sha1 = crypto.createHash('sha1').update(res.data).digest('hex');
        return !GOOGLE_PLACEHOLDERS.has(sha1);
    } catch {
        return false;
    }
}

async function fromGoogleBooks(title, author) {
    const q = `intitle:${title} inauthor:${author}`;
    const { data } = await axios.get('https://www.googleapis.com/books/v1/volumes', {
        params: { q, maxResults: 10, key: process.env.GOOGLE_BOOKS_API_KEY },
        timeout: 15000,
    });
    for (const item of data.items || []) {
        const thumb = item.volumeInfo?.imageLinks?.thumbnail;
        if (!thumb) continue;
        const base = toHttps(thumb);
        // zoom=2 is sharper, but some volumes only have a real image at zoom=1.
        for (const url of [base.replace('zoom=1', 'zoom=2'), base]) {
            if (await isRealCover(url)) return url;
        }
    }
    return null;
}

async function fromOpenLibrary(title, author) {
    const { data } = await axios.get('https://openlibrary.org/search.json', {
        params: { title, author, limit: 5, fields: 'cover_i' },
        timeout: 15000,
    });
    for (const doc of (data.docs || []).filter((d) => d.cover_i)) {
        // default=false makes Open Library answer 404 instead of a blank image.
        const url = `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`;
        if (await isRealCover(url)) return url;
    }
    return null;
}

async function findCover(title, author) {
    for (const [source, lookup] of [['Google Books', fromGoogleBooks], ['Open Library', fromOpenLibrary]]) {
        try {
            const url = await lookup(title, author);
            if (url) return { source, url };
        } catch (err) {
            console.warn(`  ${source} failed: ${err.response?.status || err.message}`);
        }
    }
    return null;
}

async function needsCover(book) {
    if (force) return true;
    if (!book.image) return true;
    return !(await isRealCover(book.image));
}

async function main() {
    await mongoose.connect(process.env.MONGODB_URI);

    const all = await Book.find({}).lean();
    const books = [];
    for (const book of all) {
        if (!book.title || !book.author) {
            console.log(`! skipped broken record ${book._id} (missing title or author)`);
            continue;
        }
        if (await needsCover(book)) books.push(book);
    }
    console.log(`\n${books.length} of ${all.length} book(s) need a cover. Mode: ${apply ? 'APPLY' : 'dry run'}\n`);

    const missing = [];
    for (const book of books) {
        const found = await findCover(book.title, book.author);
        if (!found) {
            console.log(`- no cover   ${book.title}`);
            missing.push(book.title);
        } else {
            console.log(`+ ${found.source.padEnd(12)} ${book.title}\n    ${found.url}`);
            if (apply) await Book.updateOne({ _id: book._id }, { $set: { image: found.url } });
        }
        await sleep(300); // stay well under the API rate limits
    }

    console.log(`\nDone. ${books.length - missing.length} found, ${missing.length} without a cover.`);
    if (!apply) console.log('Dry run only. Re-run with --apply to save.');
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
