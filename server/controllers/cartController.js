const User = require("../models/User");
const Book = require("../models/Book");

module.exports.addToCart = async (req, res) => {
    const userId = req.body.userId;
    const bookId = req.body.book_id;
    const quantity = Number(req.body.quantity) || 1;

    try {
        const book = await Book.findById(bookId);
        if (!book) {
            return res.status(404).json({message: "Book not found"});
        }

        // Check the user first, so stock is never taken for a user that does not exist
        const userExists = await User.exists({_id: userId});
        if (!userExists) {
            return res.status(404).json({message: "User not found"});
        }

        // Ensure book stock is available
        if (book.quantity < quantity) {
            return res.status(400).json({message: "Book is out of stock"});
        }
        // Decrement book quantity
        book.quantity -= quantity;
        await book.save();

        // If the book is already in the cart, raise that line's quantity;
        // otherwise add a new line. This keeps one cart line per book.
        let updatedUser = await User.findOneAndUpdate(
            {_id: userId, 'cart.bookId': bookId},
            {$inc: {'cart.$.quantity': quantity}},
            {new: true} // Return the updated document
        );
        if (!updatedUser) {
            updatedUser = await User.findOneAndUpdate(
                {_id: userId},
                {$push: {cart: {bookId, quantity}}},
                {new: true}
            );
        }

        return res.status(200).json({message: "Book added to cart successfully", user: updatedUser});
    } catch (error) {
        console.log(error);
        res.status(500).json({message: "Error adding book to cart"});
    }
}

module.exports.getOneUserCart = async (req, res) => {
    const userId = req.params.userId;
    console.log('userId (actually ObjectId of the User): ', userId)
    try {
        const user = await User.findById(userId).populate('cart.bookId');
        if (!user) {
            return res.status(404).json({message: "User not found"});
        }
        res.status(200).json(user.cart);
    } catch (error) {
        console.log(error)
        res.status(500).json({message: "Error fetching cart"});
    }
};

module.exports.removeFromCart = async (req, res) => {
    const userId = req.body.userId;
    const bookId = req.body.bookId;

    try {
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({message: "User not found"});
        }

        const bookInCartIndex = user.cart.findIndex(item => item.bookId.toString() === bookId.toString());

        if (bookInCartIndex === -1) {
            return res.status(404).json({message: "Book not found in cart"});
        }

        // If the quantity is more than 1, decrement. Otherwise, remove from the cart.
        if (user.cart[bookInCartIndex].quantity > 1) {
            user.cart[bookInCartIndex].quantity -= 1;
        } else {
            user.cart.splice(bookInCartIndex, 1);
        }

        // Increment the book quantity back to the inventory
        const book = await Book.findById(bookId);
        if (book) {
            book.quantity += 1;
        }

        await User.findOneAndUpdate(
            {_id: userId},
            {$set: {cart: user.cart}},
            {new: true}
        );

        await book.save();

        res.status(200).json(user.cart);
    } catch (error) {
        res.status(500).json({message: "Error decrementing book from cart"});
    }
};

module.exports.clearCart = async (req, res) => {
    const userId = req.body.userId;

    try {
        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }


        await User.findOneAndUpdate(
            { _id: userId },
            { $set: { cart: [] } },
            { new: true }
        );

        console.log('Cart cleared successfully');
        res.status(200).json({ message: "Cart cleared successfully" });
    } catch (error) {
        res.status(500).json({ message: "Error clearing cart" });
    }
};
// Empty the whole cart and give every copy back to the shop's stock.
// (clearCart above is for after a purchase, when the copies are really sold.)
module.exports.emptyCart = async (req, res) => {
    const userId = req.body.userId;

    try {
        // Swap the cart for an empty one and get the previous cart back in one
        // atomic step, so a double click cannot return the same stock twice.
        const user = await User.findOneAndUpdate(
            { _id: userId },
            { $set: { cart: [] } },
            { new: false }
        );
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        await Promise.all(user.cart.map(item =>
            Book.updateOne({ _id: item.bookId }, { $inc: { quantity: item.quantity } })
        ));

        res.status(200).json({ message: "Cart emptied" });
    } catch (error) {
        console.log(error);
        res.status(500).json({ message: "Error emptying cart" });
    }
};
