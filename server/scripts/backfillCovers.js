// Fill in missing book covers.
//
//   node server/scripts/backfillCovers.js            dry run: shows what it would write
//   node server/scripts/backfillCovers.js --apply    writes the covers to MongoDB
//   node server/scripts/backfillCovers.js --force    also replaces covers that are already set
//
// Lookup order for each book:
//   1. Google Books (uses GOOGLE_BOOKS_API_KEY from .env)
//   2. Open Library covers (no key needed)
// Books with no match are listed at the end and left untouched.

const path = require('path');
const axios = require('axios');
const mongoose = require('mongoose');

process.loadEnvFile(path.join(__dirname, '../../.env'));
const Book = require('../models/Book');

const apply = process.argv.includes('--apply');
const force = process.argv.includes('--force');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const toHttps = (url) => url.replace(/^http:\/\//, 'https://');

async function fromGoogleBooks(title, author) {
    const q = `intitle:${title} inauthor:${author}`;
    const { data } = await axios.get('https://www.googleapis.com/books/v1/volumes', {
        params: { q, maxResults: 5, key: process.env.GOOGLE_BOOKS_API_KEY },
        timeout: 15000,
    });
    const withCover = (data.items || []).find((item) => item.volumeInfo?.imageLinks?.thumbnail);
    if (!withCover) return null;
    // zoom=1 is a small thumbnail; zoom=2 is noticeably sharper at card size.
    return toHttps(withCover.volumeInfo.imageLinks.thumbnail).replace('zoom=1', 'zoom=2');
}

async function fromOpenLibrary(title, author) {
    const { data } = await axios.get('https://openlibrary.org/search.json', {
        params: { title, author, limit: 5, fields: 'cover_i' },
        timeout: 15000,
    });
    const doc = (data.docs || []).find((d) => d.cover_i);
    return doc ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : null;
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

async function main() {
    await mongoose.connect(process.env.MONGODB_URI);

    const filter = force ? {} : { $or: [{ image: { $exists: false } }, { image: null }, { image: '' }] };
    const books = await Book.find(filter).lean();
    console.log(`${books.length} book(s) to process. Mode: ${apply ? 'APPLY' : 'dry run'}\n`);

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
