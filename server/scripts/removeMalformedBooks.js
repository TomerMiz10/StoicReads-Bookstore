// Remove book records that were imported wrongly.
//
//   node server/scripts/removeMalformedBooks.js           dry run: shows what it would delete
//   node server/scripts/removeMalformedBooks.js --apply   deletes them
//
// Background: three records (bookID 21-23) were created by a CSV import that
// stored the whole header row as one field name and the whole data row as its
// value, e.g. { "bookID,title,author,...": "21,The Subtle Art...,Mark Manson,..." }.
// They have no title or author, so the shop shows them as "undefined". Each of
// them was later imported correctly, so the malformed copy is a duplicate.
//
// Safety rules, per malformed record:
//   - it is deleted only if a valid book with the same bookID (read from the
//     malformed row) already exists, so no book disappears from the shop;
//   - it is deleted only if no order and no user's cart points at it;
//   - otherwise it is reported and left alone.

const path = require('path');
const mongoose = require('mongoose');

process.loadEnvFile(path.join(__dirname, '../../.env'));
const Book = require('../models/Book');
const Order = require('../models/Order');
const User = require('../models/User');

const apply = process.argv.includes('--apply');

// Read the raw document: Book's schema would hide the odd field.
function readMalformedRow(doc) {
    const key = Object.keys(doc).find((k) => k.includes(','));
    if (!key) return null;
    const columns = key.split(',');
    const values = String(doc[key]).split(',');
    // Naive split: only bookID (the first column) is relied on for matching;
    // a title containing a comma would shift later columns, which is fine here.
    const row = {};
    columns.forEach((col, i) => { row[col] = values[i]; });
    return { key, row };
}

async function main() {
    await mongoose.connect(process.env.MONGODB_URI);

    const malformed = await Book.collection
        .find({ $or: [{ title: { $exists: false } }, { title: '' }, { title: null }] })
        .toArray();
    console.log(`${malformed.length} malformed book record(s). Mode: ${apply ? 'APPLY' : 'dry run'}\n`);

    let deleted = 0;
    for (const doc of malformed) {
        const parsed = readMalformedRow(doc);
        const label = parsed ? `${doc._id} (${parsed.row.title || 'unknown title'}, bookID ${parsed.row.bookID})` : String(doc._id);

        if (!parsed) {
            console.log(`- keep   ${label}: not the known CSV-import shape, check it by hand`);
            continue;
        }

        const duplicate = await Book.collection.findOne({
            _id: { $ne: doc._id },
            bookID: Number(parsed.row.bookID),
            title: { $exists: true, $ne: '' },
        });
        if (!duplicate) {
            console.log(`- keep   ${label}: no valid book with this bookID exists, deleting would lose the book`);
            continue;
        }

        const inOrders = await Order.countDocuments({ 'items.bookId': doc._id });
        const inCarts = await User.countDocuments({ 'cart.bookId': doc._id });
        if (inOrders || inCarts) {
            console.log(`- keep   ${label}: still referenced by ${inOrders} order(s) and ${inCarts} cart(s)`);
            continue;
        }

        console.log(`- delete ${label}: duplicate of "${duplicate.title}" (${duplicate._id}), not referenced`);
        if (apply) {
            await Book.collection.deleteOne({ _id: doc._id });
            deleted += 1;
        }
    }

    console.log(apply ? `\nDeleted ${deleted} record(s).` : '\nDry run only. Re-run with --apply to delete.');
    await mongoose.disconnect();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
