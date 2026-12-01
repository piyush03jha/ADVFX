import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../../", import.meta.url);

test("custom studio reviews on a second page before creating the request", async () => {
  const page = await readFile(new URL("src/app/custom/page.tsx", root), "utf8");
  const form = await readFile(new URL("src/components/custom/CustomForm.tsx", root), "utf8");
  const confirmation = await readFile(new URL("src/components/custom/CustomRequestConfirmation.tsx", root), "utf8");

  assert.match(page, /router\.push\(`\/custom\/confirm\?draft=/);
  assert.doesNotMatch(form, /fetch\("\/api\/custom-requests"/);
  assert.match(confirmation, /buildCustomRequestPayload\(draft, shippingAddressId, draftId\)/);
  assert.match(confirmation, /fetch\("\/api\/custom-requests"/);
  assert.match(confirmation, /X-Upload-Key/);
  assert.match(confirmation, /draft\.modelFile \? \[draft\.modelFile\] : \[\]/);
  assert.match(confirmation, /No 3D file — that&apos;s okay/);
  assert.match(form, /function invalidateQuote\(\)[\s\S]*setServerPrice\(null\)/);
  assert.match(form, /onChange=\{\(event\) => \{\s*invalidateQuote\(\);\s*setCustomHeight/);
});

test("contact details are snapshotted and manual payment reuses order shipment tracking", async () => {
  const service = await readFile(new URL("../3d-commerce-api/src/custom-build/custom-build.service.ts", root), "utf8");
  const schema = await readFile(new URL("../3d-commerce-api/prisma/schema.prisma", root), "utf8");
  const admin = await readFile(new URL("src/components/admin/CustomRequestFulfillment.tsx", root), "utf8");
  const account = await readFile(new URL("src/app/account/custom-requests/[id]/page.tsx", root), "utf8");

  assert.match(schema, /contactPhone\s+String\?/);
  assert.match(schema, /shippingAddressSnapshot\s+Json\?/);
  assert.match(schema, /MANUAL/);
  assert.match(service, /confirmManualPayment/);
  assert.match(service, /provider: "MANUAL"/);
  assert.match(service, /shipment: \{ create: \{ status: "PENDING" \} \}/);
  assert.match(admin, /Record payment received/);
  assert.match(admin, /Save shipment tracking/);
  assert.match(admin, /api\/admin\/shipments\/order/);
  assert.match(account, /Shipment tracking/);
  assert.match(account, /trackingNumber/);
});

test("confirmation URLs are excluded from search indexing", async () => {
  const layout = await readFile(new URL("src/app/custom/confirm/layout.tsx", root), "utf8");
  assert.match(layout, /index: false/);
  assert.match(layout, /follow: false/);
});

test("custom request workflow keeps phone and tablet layouts touch-safe", async () => {
  const form = await readFile(new URL("src/components/custom/CustomForm.tsx", root), "utf8");
  const uploads = await readFile(new URL("src/components/custom/CustomUploadZone.tsx", root), "utf8");
  const confirmation = await readFile(new URL("src/components/custom/CustomRequestConfirmation.tsx", root), "utf8");
  const account = await readFile(new URL("src/app/account/custom-requests/[id]/page.tsx", root), "utf8");
  const admin = await readFile(new URL("src/components/admin/CustomRequestFulfillment.tsx", root), "utf8");

  assert.match(form, /wide:grid-cols-\[minmax\(0,1\.08fr\)_minmax\(440px,0\.92fr\)\]/);
  assert.match(form, /pr-16[\s\S]*sm:pr-0/);
  assert.match(uploads, /h-11 w-11/);
  assert.match(confirmation, /xl:grid-cols-\[minmax\(0,1fr\)_minmax\(0,0\.72fr\)\]/);
  assert.match(account, /xl:grid-cols-\[minmax\(0,1fr\)_360px\]/);
  assert.match(admin, /w-full[\s\S]*sm:w-auto/);
});
