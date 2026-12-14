let books = [];
const baseUrl = 'http://localhost:3000';
const totalPriceDiv = document.querySelector('#total-price');
const tableBody = document.querySelector('.table tbody');

const removeFromCart = (bookId, userId, silent = false) => {
    $.ajax({
        url: baseUrl + '/cart/removeFromCart',
        type: 'POST',
        data: {bookId, userId},
        success: function (cart) {
            if (!silent) alert('Book removed from cart successfully!');
            // Stay on the cart: reload so rows, quantities, total and the
            // navbar count all reflect the server's updated cart.
            window.location.reload();
        },
        error: function (error) {
            console.error('Error removing book from cart:', error);
            alert('Error removing book from cart. Please try again.');
        }
    });
};
// Clear cart: remove every book at once. The server also returns all copies to
// the shop's stock (unlike /cart/clearCart, which is used after a purchase).
const emptyCart = (userId) => {
    if (!confirm('Remove all books from your cart?')) return;
    $.ajax({
        url: baseUrl + '/cart/emptyCart',
        type: 'POST',
        data: {userId},
        success: function () {
            window.location.reload();
        },
        error: function (error) {
            console.error('Error emptying cart:', error);
            alert('Error emptying the cart. Please try again.');
        }
    });
};

// Plus button: add one more copy through the same endpoint the book page uses.
const addOneToCart = (bookId, userId) => {
    $.ajax({
        url: baseUrl + '/cart/addToCart',
        type: 'POST',
        data: {book_id: bookId, userId},
        success: function () {
            window.location.reload();
        },
        error: function (error) {
            const message = (error.responseJSON && error.responseJSON.message) || '';
            alert(message.includes('out of stock')
                ? 'No more copies of this book are in stock.'
                : 'Error adding book to cart. Please try again.');
        }
    });
};

const createQuantityButton = (symbol, label, onClick) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = symbol;
    button.classList.add('qty-btn');
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onClick);
    return button;
};

const mapBookToTableRow = (book, userId) => {
    const row = document.createElement('tr');

    // Title
    const titleCell = document.createElement('td');
    titleCell.textContent = book.title;
    row.appendChild(titleCell);

    // Author
    const authorCell = document.createElement('td');
    authorCell.textContent = book.author;
    row.appendChild(authorCell);

    // Quantity - Assuming you pass the quantity within the book object for cart purposes
    const quantityCell = document.createElement('td');
    const quantityControl = document.createElement('div');
    quantityControl.classList.add('qty-control');
    const quantityValue = document.createElement('span');
    quantityValue.classList.add('qty-value');
    quantityValue.textContent = book.quantity;
    quantityControl.appendChild(createQuantityButton(
        '−', `Remove one copy of ${book.title}`, () => removeFromCart(book._id, userId, true)));
    quantityControl.appendChild(quantityValue);
    quantityControl.appendChild(createQuantityButton(
        '+', `Add one more copy of ${book.title}`, () => addOneToCart(book._id, userId)));
    quantityCell.appendChild(quantityControl);
    row.appendChild(quantityCell);

    // Price
    const priceCell = document.createElement('td');
    priceCell.textContent = `$${book.price}`;
    row.appendChild(priceCell);

    // Action (Remove Button)
    const actionCell = document.createElement('td');
    const removeButton = document.createElement('button');
    removeButton.textContent = "Remove";
    removeButton.classList.add('btn', 'btn-danger', 'btn-sm', 'remove-from-cart');
    removeButton.addEventListener('click', () => removeFromCart(book._id, userId));
    actionCell.appendChild(removeButton);
    row.appendChild(actionCell);

    return row;
}

function fetchAndRenderCart(userId) {
    $.ajax({
        url: baseUrl + '/cart/getCart/' + userId,
        type: 'GET',
        success: function (cartItems) {
            const tableBody = $('.table tbody');
            tableBody.empty();  // Clear current contents
            cartItems.forEach(item => {
                const book = item.bookId; // because we populated the book details
                book.quantity = item.quantity; // Add quantity to book object for the mapper function
                tableBody.append(mapBookToTableRow(book, userId));
            });
            totalPriceDiv.textContent = "total price: " + calculateTotalPrice(cartItems) + "$";
            document.getElementById('cart-item-count').textContent = cartItems.length;

            if(cartItems.length > 0) {
                createPurchaseButton(userId, cartItems);
            }
        },
        error: function (error) {
            console.error('Error fetching cart:', error);
            alert('Error fetching cart. Please try again.');
        }
    });
}

function calculateTotalPrice(cartItems) {
    return cartItems.reduce((total, item) => {
        return total + item.bookId.price * item.quantity;
    }, 0);
}

function createPurchaseButton(userId, cartItems) {
    const purchaseButtonContainer = document.createElement('div');
    purchaseButtonContainer.classList.add('purchase-button-container');

    const purchaseButton = document.createElement('button');
    purchaseButton.textContent = "Purchase";
    purchaseButton.classList.add('btn', 'btn-primary', 'btn-purchase');
    purchaseButton.type = 'button';
    purchaseButton.addEventListener('click', () =>  handlePurchase(userId, cartItems));
    const clearButton = document.createElement('button');
    clearButton.textContent = "Clear cart";
    clearButton.classList.add('btn', 'btn-clear-cart');
    clearButton.type = 'button';
    clearButton.addEventListener('click', () => emptyCart(userId));

    purchaseButtonContainer.appendChild(clearButton);
    purchaseButtonContainer.appendChild(purchaseButton);

    document.querySelector('#total-price').after(purchaseButtonContainer);
}

function mapCartIntoItems(cartItems){
    return items = cartItems.map(item =>({
        bookId: item.bookId._id,
        quantity: item.quantity
    }));
}

async function clearCartView(userId) {
    $.ajax({
        url: baseUrl + '/cart/clearCart',
        type: 'PUT',
        data: {userId},
        success: function(response) {
            window.location.href = 'orderSuccess.html';
        },
        error: function(error) {
            console.log('Error Clearing Cart. Please try again.', error);
        }
    });
}

function handlePurchase(userId, cartItems) {
    const orderData = {
        userID: userId,
        items: JSON.stringify(mapCartIntoItems(cartItems)),
        totalPrice: calculateTotalPrice(cartItems)
    };

    // console.log('cartModel - this is orderData: ', orderData);
    $.ajax({
        url: baseUrl + '/order/createOrder/',
        type: 'POST',
        data: orderData,
        success: function(response) {
            //console.log('Order created successfully:', response);
            alert('Order placed successfully');
            clearCartView(userId);
        },
        error: function(error) {
            console.error('Error creating order:', error);
            alert('Error placing order. Please try again.');
        }
    });

}

window.onload = async () => {
    const response = await fetch(baseUrl + '/auth/status', {
        method: 'GET',
        credentials: 'include'
    });
    const data = await response.json();
    if (data.status) {
        // console.table('Current user info: ', data);
        const userId = data.userId;
        fetchAndRenderCart(userId);
    }
    else {
        alert('Please login to view your cart')
        window.location.href = 'login.html';
    }
}