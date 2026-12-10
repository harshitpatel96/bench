import { test, expect } from "bun:test";
import { calculateOrderTotal } from "../pricing/calculate";
import type { CartItem } from "../pricing/types";

// Tests for existing behavior that must be preserved

test("rounding to nearest cent", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 33.33, category: "book", quantity: 1 },
    { id: "2", name: "Book 2", price: 33.33, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Tax on $66.66 at 9% = $5.9994, rounds to $6.00
  expect(result.tax).toBeCloseTo(6.0, 1);
});

test("invalid coupon is ignored", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 100, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items, { coupon: "INVALID" });
  expect(result.subtotal).toBe(100);
});

test("empty cart", () => {
  const result = calculateOrderTotal([]);
  expect(result.subtotal).toBe(0);
  expect(result.tax).toBe(0);
  expect(result.shipping).toBe(5); // Base shipping
});

// Tests for new promotion: buy 3 books, cheapest is free
// Per prompt: "When 3 or more books are in the cart, the cheapest book is free"

test("3 books - cheapest free", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 10, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Cheapest ($10) is free: $30 + $20 = $50
  expect(result.subtotal).toBe(50);
});

test("4 books - cheapest free", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 40, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 30, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 20, category: "book", quantity: 1 },
    { id: "4", name: "Book D", price: 10, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Cheapest ($10) is free: $40 + $30 + $20 = $90
  expect(result.subtotal).toBe(90);
});

test("mixed categories - only books count for promotion", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
    { id: "3", name: "Gadget", price: 5, category: "electronics", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Only 2 books, so no free book
  expect(result.subtotal).toBe(55);
});

test("cheapest book not first", () => {
  const items: CartItem[] = [
    { id: "1", name: "Cheap Book", price: 5, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 30, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 25, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Cheapest ($5) is free: $30 + $25 = $55
  expect(result.subtotal).toBe(55);
});

test("2 books - no free book", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Only 2 books, no promotion
  expect(result.subtotal).toBe(50);
});

test("3 books with 2-for-50 deal", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 80, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 60, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 20, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Cheapest ($20) is free, leaving books at $80 and $60
  // 2-for-50 applies to remaining books: $50 + $50 = $100
  expect(result.subtotal).toBe(100);
});

test("3 books with coupon 10OFF", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 10, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items, { coupon: "10OFF" });
  // Cheapest free: $30 + $20 = $50
  // 10% off: $45
  expect(result.subtotal).toBeCloseTo(45);
});

test("books with same price - one free", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 20, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 20, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // All same price, one free: $20 + $20 = $40
  expect(result.subtotal).toBe(40);
});

test("5 books - cheapest free", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 50, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 40, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 30, category: "book", quantity: 1 },
    { id: "4", name: "Book D", price: 20, category: "book", quantity: 1 },
    { id: "5", name: "Book E", price: 10, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Cheapest ($10) is free: $50 + $40 + $30 + $20 = $140
  expect(result.subtotal).toBe(140);
});
