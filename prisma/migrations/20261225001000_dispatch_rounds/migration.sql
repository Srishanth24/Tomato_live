BEGIN;
ALTER TABLE "Order" ADD COLUMN "estimatedReadyAt" TIMESTAMP(3),
    ADD COLUMN "dispatchRound" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "dispatchRoundsUsed" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "dispatchNextAt" TIMESTAMP(3),
    ADD COLUMN "dispatchExhaustedAt" TIMESTAMP(3),
    ADD COLUMN "dispatchExhaustionReason" TEXT;
ALTER TABLE "DispatchOffer" ADD COLUMN "round" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "DispatchOffer_orderId_riderId_round_key" ON "DispatchOffer"("orderId", "riderId", "round");
DROP INDEX "DispatchOffer_orderId_riderId_key";
CREATE INDEX "Order_dispatch_due_idx" ON "Order"("status", "dispatchExhaustedAt", "dispatchNextAt", "id");
COMMIT;
