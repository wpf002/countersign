-- CreateEnum
CREATE TYPE "SignalStatus" AS ENUM ('PASS', 'WARN', 'FAIL');

-- CreateTable
CREATE TABLE "VendorScan" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "status" "SignalStatus" NOT NULL,
    "signals" JSONB NOT NULL,
    "error" TEXT,
    "scannedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorScan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorScan_vendorId_scannedAt_idx" ON "VendorScan"("vendorId", "scannedAt");

-- AddForeignKey
ALTER TABLE "VendorScan" ADD CONSTRAINT "VendorScan_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
