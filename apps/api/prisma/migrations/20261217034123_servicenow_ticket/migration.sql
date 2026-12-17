-- AlterTable
ALTER TABLE "VendorRequest" ADD COLUMN     "ticketNumber" TEXT,
ADD COLUMN     "ticketState" TEXT,
ADD COLUMN     "ticketSyncedAt" TIMESTAMP(3),
ADD COLUMN     "ticketSysId" TEXT;
