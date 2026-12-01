ALTER TABLE "CustomRequest"
  ADD COLUMN "submissionKey" TEXT,
  ADD COLUMN "contactName" TEXT,
  ADD COLUMN "contactPhone" TEXT,
  ADD COLUMN "shippingAddressSnapshot" JSONB;

ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'MANUAL';

ALTER TABLE "CustomRequestMedia" ADD COLUMN "clientUploadKey" TEXT;

CREATE UNIQUE INDEX "CustomRequest_submissionKey_key" ON "CustomRequest"("submissionKey");
CREATE UNIQUE INDEX "CustomRequestMedia_customRequestId_clientUploadKey_key"
  ON "CustomRequestMedia"("customRequestId", "clientUploadKey");
