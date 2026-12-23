CREATE TYPE "DispatchOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED');
ALTER TABLE "Rider" ADD CONSTRAINT "Rider_capacity_positive_check" CHECK ("capacity" > 0);

ALTER TABLE "Order"
  ADD COLUMN "riderId" TEXT,
  ADD COLUMN "deliveryLatitude" DOUBLE PRECISION,
  ADD COLUMN "deliveryLongitude" DOUBLE PRECISION;

CREATE TABLE "DispatchOffer" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "riderId" TEXT NOT NULL,
  "status" "DispatchOfferStatus" NOT NULL DEFAULT 'PENDING',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt" TIMESTAMP(3),
  CONSTRAINT "DispatchOffer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DispatchOutbox" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "dispatchKey" TEXT NOT NULL,
  "eventType" TEXT NOT NULL DEFAULT 'ORDER_READY',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publishedAt" TIMESTAMP(3),
  CONSTRAINT "DispatchOutbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DispatchOffer_orderId_riderId_key" ON "DispatchOffer"("orderId", "riderId");
CREATE INDEX "DispatchOffer_riderId_status_expiresAt_idx" ON "DispatchOffer"("riderId", "status", "expiresAt");
CREATE INDEX "DispatchOffer_orderId_status_expiresAt_idx" ON "DispatchOffer"("orderId", "status", "expiresAt");
CREATE UNIQUE INDEX "DispatchOutbox_dispatchKey_key" ON "DispatchOutbox"("dispatchKey");
CREATE INDEX "DispatchOutbox_orderId_publishedAt_idx" ON "DispatchOutbox"("orderId", "publishedAt");
CREATE INDEX "DispatchOutbox_publishedAt_createdAt_idx" ON "DispatchOutbox"("publishedAt", "createdAt");
CREATE INDEX "Order_riderId_status_idx" ON "Order"("riderId", "status");

ALTER TABLE "Order" ADD CONSTRAINT "Order_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DispatchOffer" ADD CONSTRAINT "DispatchOffer_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DispatchOffer" ADD CONSTRAINT "DispatchOffer_riderId_fkey" FOREIGN KEY ("riderId") REFERENCES "Rider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DispatchOutbox" ADD CONSTRAINT "DispatchOutbox_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
