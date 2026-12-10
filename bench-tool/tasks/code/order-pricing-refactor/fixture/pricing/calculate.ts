import type { CartItem, OrderTotal, OrderOptions } from "./types";

export function calculateOrderTotal(
  items: CartItem[],
  options: OrderOptions = {}
): OrderTotal {
  // Calculate base subtotal
  let subtotal = 0;
  const bookItems: CartItem[] = [];
  const otherItems: CartItem[] = [];

  for (const item of items) {
    if (item.category === "book") {
      bookItems.push(item);
    } else {
      otherItems.push(item);
    }
  }

  // Add other items at full price
  for (const item of otherItems) {
    subtotal = subtotal + item.price * item.quantity;
  }

  // 2-for-50 deal for books
  let bookCount = 0;
  let bookTotal = 0;
  for (const item of bookItems) {
    bookCount = bookCount + item.quantity;
    if (item.quantity >= 2) {
      // Each book capped at $50 if 2 or more books total
      if (bookCount >= 2) {
        bookTotal = bookTotal + 50 * item.quantity;
      } else {
        bookTotal = bookTotal + item.price * item.quantity;
      }
    } else {
      // Single book
      if (bookCount >= 2) {
        if (item.price > 50) {
          bookTotal = bookTotal + 50;
        } else {
          bookTotal = bookTotal + item.price;
        }
      } else {
        bookTotal = bookTotal + item.price;
      }
    }
  }
  // Check if deal applies
  if (bookCount >= 2) {
    // Recalculate with cap
    bookTotal = 0;
    for (const item of bookItems) {
      const price = item.price > 50 ? 50 : item.price;
      bookTotal = bookTotal + price * item.quantity;
    }
  } else {
    bookTotal = 0;
    for (const item of bookItems) {
      bookTotal = bookTotal + item.price * item.quantity;
    }
  }
  subtotal = subtotal + bookTotal;

  // Apply coupon
  if (options.coupon === "10OFF") {
    subtotal = subtotal * 0.9;
  } else if (options.coupon === "SAVE20") {
    subtotal = subtotal - 20;
    if (subtotal < 0) {
      subtotal = 0;
    }
  }

  // Calculate shipping
  let shipping = 5; // base rate
  let itemCount = 0;
  for (const item of items) {
    itemCount = itemCount + item.quantity;
  }
  shipping = shipping + itemCount;

  // Free shipping over $50
  if (subtotal >= 50) {
    shipping = 0;
  }

  // Apply FREESHIP coupon
  if (options.coupon === "FREESHIP") {
    shipping = 0;
  }

  // Calculate tax (9%)
  const tax = subtotal * 0.09;

  // Round to nearest cent
  const roundedSubtotal = Math.round(subtotal * 100) / 100;
  const roundedTax = Math.round(tax * 100) / 100;

  const total = roundedSubtotal + roundedTax + shipping;

  return {
    subtotal: roundedSubtotal,
    tax: roundedTax,
    shipping,
    total: Math.round(total * 100) / 100,
  };
}
