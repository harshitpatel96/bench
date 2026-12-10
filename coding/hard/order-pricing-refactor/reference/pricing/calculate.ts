import type { CartItem, OrderTotal, OrderOptions } from "./types";

// Constants
const TAX_RATE = 0.09;
const FREE_SHIPPING_THRESHOLD = 50;
const BASE_SHIPPING = 5;
const PER_ITEM_SHIPPING = 1;
const BOOK_DEAL_MIN_QUANTITY = 2;
const BOOK_DEAL_MAX_PRICE = 50;
const BUY_3_BOOKS_MIN_QUANTITY = 3;

// Coupon codes
const COUPON_10_PERCENT_OFF = "10OFF";
const COUPON_20_DOLLARS_OFF = "SAVE20";
const COUPON_FREE_SHIPPING = "FREESHIP";

// Apply 2-for-50 deal to books: cap each book price at $50 when 2+ books
function applyBookDeal(books: CartItem[]): number {
  if (books.length < BOOK_DEAL_MIN_QUANTITY) {
    return books.reduce((sum, book) => sum + book.price, 0);
  }
  return books.reduce(
    (sum, book) => sum + Math.min(book.price, BOOK_DEAL_MAX_PRICE),
    0
  );
}

// Apply buy-3-books promotion: cheapest book is free when 3+ books
// Returns remaining books (with cheapest removed) and the discount amount
function applyBuy3Promotion(books: CartItem[]): {
  books: CartItem[];
  discount: number;
} {
  if (books.length < BUY_3_BOOKS_MIN_QUANTITY) {
    return { books, discount: 0 };
  }

  // Sort by price to find cheapest
  const sorted = [...books].sort((a, b) => a.price - b.price);
  const cheapest = sorted[0];

  // Remove one instance of the cheapest book (it's free)
  const remainingBooks: CartItem[] = [];
  let removed = false;
  for (const book of books) {
    if (!removed && book.id === cheapest.id && book.price === cheapest.price) {
      removed = true;
      continue;
    }
    remainingBooks.push(book);
  }

  return { books: remainingBooks, discount: cheapest.price };
}

// Apply coupon discount to subtotal
function applyCoupon(subtotal: number, coupon?: string): number {
  if (coupon === COUPON_10_PERCENT_OFF) {
    return subtotal * 0.9;
  }
  if (coupon === COUPON_20_DOLLARS_OFF) {
    return Math.max(0, subtotal - 20);
  }
  return subtotal;
}

// Calculate shipping based on subtotal, item count, and coupon
function calculateShipping(
  subtotal: number,
  itemCount: number,
  coupon?: string
): number {
  if (coupon === COUPON_FREE_SHIPPING) {
    return 0;
  }
  if (subtotal >= FREE_SHIPPING_THRESHOLD) {
    return 0;
  }
  return BASE_SHIPPING + PER_ITEM_SHIPPING * itemCount;
}

export function calculateOrderTotal(
  items: CartItem[],
  options: OrderOptions = {}
): OrderTotal {
  if (items.length === 0) {
    return { subtotal: 0, tax: 0, shipping: BASE_SHIPPING, total: BASE_SHIPPING };
  }

  // Expand items by quantity for per-unit calculations
  const expandedItems: CartItem[] = [];
  for (const item of items) {
    for (let i = 0; i < item.quantity; i++) {
      expandedItems.push({ ...item, quantity: 1 });
    }
  }

  // Separate books and other items
  const books = expandedItems.filter((item) => item.category === "book");
  const others = expandedItems.filter((item) => item.category !== "book");

  // Calculate other items subtotal (no deals apply)
  const othersSubtotal = others.reduce((sum, item) => sum + item.price, 0);

  // Apply buy-3-books promotion (cheapest free)
  const { books: remainingBooks, discount: freeBookDiscount } =
    applyBuy3Promotion(books);

  // Apply 2-for-50 deal to remaining books
  const booksSubtotal = applyBookDeal(remainingBooks);

  // Combine subtotals
  let subtotal = othersSubtotal + booksSubtotal;

  // Apply coupon
  subtotal = applyCoupon(subtotal, options.coupon);

  // Calculate shipping
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const shipping = calculateShipping(subtotal, itemCount, options.coupon);

  // Calculate tax
  const tax = subtotal * TAX_RATE;

  // Round to nearest cent
  const roundedSubtotal = Math.round(subtotal * 100) / 100;
  const roundedTax = Math.round(tax * 100) / 100;
  const total = Math.round((roundedSubtotal + roundedTax + shipping) * 100) / 100;

  return {
    subtotal: roundedSubtotal,
    tax: roundedTax,
    shipping,
    total,
  };
}
