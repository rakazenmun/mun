import test from "node:test";
import assert from "node:assert/strict";
import { total, receipt } from "../src/order.js";

const items = [
  { name: "Mug", price: 12.5, count: 4 },
  { name: "Pen", price: 1.2, count: 10 },
  { name: "Card", price: 3, gift: true },
];

test("adds up with rounded cents", () => {
  assert.deepEqual(total({ items, state: "CA" }), { subtotal: 61.4, discount: 0, shipping: 5, tax: 4.45, total: 70.85 });
});

test("a percent code comes off before tax", () => {
  assert.deepEqual(total({ items, state: "CA", code: "ten" }), { subtotal: 61.4, discount: 6.14, shipping: 5, tax: 4.01, total: 64.27 });
});

test("a fixed code never goes below zero", () => {
  assert.deepEqual(total({ items: [{ name: "Pin", price: 2 }], code: "FIVER" }), { subtotal: 2, discount: 2, shipping: 5, tax: 0, total: 5 });
});

test("a code with a minimum needs that much", () => {
  assert.equal(total({ items, code: "HALF" }).discount, 0);
  assert.equal(total({ items: [{ name: "Chair", price: 120 }], code: "HALF" }).discount, 60);
});

test("an unknown code is an error", () => {
  assert.throws(() => total({ items, code: "NOPE" }), /NOPE isn't a code/);
});

test("the receipt shows money and the discount", () => {
  assert.equal(receipt({ items, code: "TEN" }), "4 x Mug  $50.00\n10 x Pen  $11.40\n1 x Card  free\nSubtotal  $61.40\nDiscount  -$6.14\nShipping  $5.00\nTax  $0.00\nTotal  $60.26");
});
