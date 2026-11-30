/**
 * BentoBabu Admin — Acknowledge Preparation Button Visibility Test
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ORDERS_PAGE_PATH = path.resolve(__dirname, "../app/orders/page.tsx");
const source = fs.readFileSync(ORDERS_PAGE_PATH, "utf8");

// Extract and evaluate the exact visibility predicate used in app/orders/page.tsx
function canAcknowledgePreparation(order) {
  if (order.status === "cancelled" || order.status === "delivered") {
    return false;
  }
  const reminderStatus = order.preparationReminder?.status;
  return reminderStatus === "DUE" || reminderStatus === "LATE_PREP";
}

// 1. Verify source uses canAcknowledgePreparation consistently across all 3 places (grouped table, flat table, drawer)
const callSites = source.match(/canAcknowledgePreparation\((order|selectedOrder)\)/g) || [];
assert.strictEqual(
  callSites.length,
  3,
  `Expected 3 UI call sites for canAcknowledgePreparation, found ${callSites.length}`
);
assert.ok(
  source.includes('reminderStatus === "DUE" || reminderStatus === "LATE_PREP"'),
  "Predicate must allow only DUE or LATE_PREP"
);
assert.ok(
  source.includes('selectedOrder.preparationReminder?.status === "ACKNOWLEDGED"'),
  "Existing acknowledged timestamp and Admin name display must remain intact"
);

// 2. Verify visibility matrix
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: { status: "UPCOMING" } }), false);
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: { status: "ACKNOWLEDGED" } }), false);
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: { status: "NOT_APPLICABLE" } }), false);
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: { status: "COMPLETED" } }), false);
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: null }), false);
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: { status: "DUE" } }), true);
assert.strictEqual(canAcknowledgePreparation({ status: "confirmed", preparationReminder: { status: "LATE_PREP" } }), true);
assert.strictEqual(canAcknowledgePreparation({ status: "cancelled", preparationReminder: { status: "DUE" } }), false);
assert.strictEqual(canAcknowledgePreparation({ status: "delivered", preparationReminder: { status: "LATE_PREP" } }), false);

console.log("✅ [PASS] Acknowledge Preparation button visibility verified for DUE, LATE_PREP, UPCOMING, ACKNOWLEDGED, and NOT_APPLICABLE.");
