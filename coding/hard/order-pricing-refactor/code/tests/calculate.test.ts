import { test, expect } from "bun:test";
import { calculateOrderTotal } from "../pricing/calculate";
import type { CartItem } from "../pricing/types";

test("basic cart total", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 20, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 30, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  expect(result.subtotal).toBe(50);
  expect(result.tax).toBeCloseTo(4.5);
  expect(result.shipping).toBe(7); // $5 base + $2 items
  expect(result.total).toBeCloseTo(61.5);
});

test("2-for-50 deal applies to books", () => {
  const items: CartItem[] = [
    { id: "1", name: "Expensive Book", price: 80, category: "book", quantity: 1 },
    { id: "2", name: "Cheap Book", price: 20, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // Each book capped at $50: $50 + $20 = $70 (first capped, second under)
  expect(result.subtotal).toBe(70);
});

test("2-for-50 deal with quantity", () => {
  const items: CartItem[] = [
    { id: "1", name: "Expensive Book", price: 80, category: "book", quantity: 2 },
  ];
  const result = calculateOrderTotal(items);
  // 2 books, each capped at $50
  expect(result.subtotal).toBe(100);
});

test("coupon 10OFF", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 100, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items, { coupon: "10OFF" });
  expect(result.subtotal).toBe(90); // 10% off
});

test("coupon SAVE20", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 100, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items, { coupon: "SAVE20" });
  expect(result.subtotal).toBe(80); // $20 off
});

test("coupon FREESHIP", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 20, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items, { coupon: "FREESHIP" });
  expect(result.shipping).toBe(0);
});

test("free shipping threshold", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 50, category: "book", quantity: 1 },
    { id: "2", name: "Book 2", price: 10, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  expect(result.shipping).toBe(0); // Subtotal $60 >= $50
});

test("tax calculation", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 100, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  expect(result.tax).toBeCloseTo(9); // 9% of $100
});

test("mixed categories", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Gadget", price: 50, category: "electronics", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  // No 2-for-50 because only 1 book
  expect(result.subtotal).toBe(80);
});
