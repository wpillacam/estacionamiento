CREATE TYPE "CommercialStatus" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED');

CREATE TABLE "PlatformClient" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT,
  "accessKeyHash" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformClient_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformClient_ownerId_fkey" FOREIGN KEY ("ownerId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PlatformClient_ownerId_key" ON "PlatformClient"("ownerId");
CREATE UNIQUE INDEX "PlatformClient_accessKeyHash_key" ON "PlatformClient"("accessKeyHash");

CREATE TABLE "CommercialSubscription" (
  "clientId" TEXT NOT NULL,
  "plan" TEXT NOT NULL,
  "status" "CommercialStatus" NOT NULL DEFAULT 'TRIAL',
  "monthlyCents" INTEGER NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "renewsAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommercialSubscription_pkey" PRIMARY KEY ("clientId"),
  CONSTRAINT "CommercialSubscription_monthly_check" CHECK ("monthlyCents" >= 0),
  CONSTRAINT "CommercialSubscription_clientId_fkey" FOREIGN KEY ("clientId")
    REFERENCES "PlatformClient"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "CommercialSubscription_status_renewsAt_idx"
  ON "CommercialSubscription"("status", "renewsAt");
