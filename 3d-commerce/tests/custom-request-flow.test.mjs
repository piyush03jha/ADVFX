import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCustomRequestPayload,
  normalizeIndianMobile,
  validateCustomContact,
} from "../src/lib/custom-request-validation.mjs";

test("custom contact validation accepts common Indian WhatsApp formats", () => {
  assert.equal(normalizeIndianMobile("+91 98765 43210"), "9876543210");
  assert.equal(normalizeIndianMobile("09876543210"), "9876543210");
  assert.equal(normalizeIndianMobile("12345"), null);

  assert.deepEqual(validateCustomContact({
    fullName: "A Customer",
    phone: "+91 98765 43210",
    line1: "1 Model Street",
    line2: "",
    city: "Delhi",
    state: "Delhi",
    postalCode: "110001",
  }), {});
});

test("custom contact validation reports task-specific mobile and address errors", () => {
  const errors = validateCustomContact({
    fullName: "",
    phone: "555",
    line1: "",
    line2: "",
    city: "",
    state: "",
    postalCode: "12A",
  });
  assert.match(errors.fullName, /full name/i);
  assert.match(errors.phone, /10-digit Indian WhatsApp/i);
  assert.match(errors.line1, /delivery address/i);
  assert.match(errors.postalCode, /6-digit PIN/i);
});

test("custom request payload carries the stable submission and owned address ids", () => {
  const payload = buildCustomRequestPayload({
    category: "person",
    categoryLabel: "Person",
    bodyType: "full",
    bodyLabel: "Full body",
    frameType: "couple",
    frameLabel: "Couple",
    sizeCm: 15,
    sizeLabel: "Height 15 cm",
    details: "Standing pose",
  }, "address-1", "draft-1");

  assert.equal(payload.submissionKey, "draft-1");
  assert.equal(payload.shippingAddressId, "address-1");
  assert.equal(payload.personCount, 2);
  assert.equal(payload.sizeCm, 15);
  assert.match(payload.requirements, /Standing pose/);
});
