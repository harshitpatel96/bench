import { test, expect } from "bun:test";
import { calculateOrderTotal } from "../pricing/calculate";
import type { CartItem } from "../pricing/types";

// Additional tests for the new promotion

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

test("2 books - no free book", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items);
  expect(result.subtotal).toBe(50);
});

test("3 books with coupon", () => {
  const items: CartItem[] = [
    { id: "1", name: "Book A", price: 30, category: "book", quantity: 1 },
    { id: "2", name: "Book B", price: 20, category: "book", quantity: 1 },
    { id: "3", name: "Book C", price: 10, category: "book", quantity: 1 },
  ];
  const result = calculateOrderTotal(items, { coupon: "10OFF" });
  // Free book: $50, then 10% off: $45
  expect(result.subtotal).toBeCloseTo(45);
});
