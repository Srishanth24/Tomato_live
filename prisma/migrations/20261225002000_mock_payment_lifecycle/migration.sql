BEGIN;
ALTER TABLE "Payment" ADD COLUMN "eventType" TEXT NOT NULL DEFAULT 'payment.succeeded';
UPDATE "Payment" SET "eventType" = 'payment.failed' WHERE "status" = 'FAILED';
CREATE TYPE "MockRefundStatus" AS ENUM ('REQUESTED', 'PROCESSED', 'FAILED');
CREATE TABLE "MockRefund" (
    "orderId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "MockRefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MockRefund_pkey" PRIMARY KEY ("orderId"),
    CONSTRAINT "MockRefund_positive_amount" CHECK ("amount" > 0),
    CONSTRAINT "MockRefund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "MockRefund" ("orderId", "amount", "updatedAt")
SELECT "id", "total", CURRENT_TIMESTAMP FROM "Order"
WHERE "status" = 'CANCELLED' AND "paymentStatus" = 'SUCCEEDED' AND "total" > 0;
COMMIT;
