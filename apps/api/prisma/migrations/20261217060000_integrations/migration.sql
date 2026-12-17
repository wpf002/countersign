-- CreateEnum
CREATE TYPE "IntegrationKind" AS ENUM ('SLACK', 'TICKET_WEBHOOK', 'SERVICENOW', 'ZIP');

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "sigLiteMapping" JSONB;

-- AlterTable
ALTER TABLE "VendorRequest" ADD COLUMN     "zipLink" TEXT,
ADD COLUMN     "zipRequestId" TEXT,
ADD COLUMN     "zipRequestNumber" TEXT;

-- CreateTable
CREATE TABLE "Integration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'default',
    "kind" "IntegrationKind" NOT NULL,
    "settings" JSONB NOT NULL,
    "secret" TEXT NOT NULL,
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Integration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Integration_tenantId_kind_key" ON "Integration"("tenantId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "VendorRequest_tenantId_zipRequestId_key" ON "VendorRequest"("tenantId", "zipRequestId");

-- AddForeignKey
ALTER TABLE "Integration" ADD CONSTRAINT "Integration_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

