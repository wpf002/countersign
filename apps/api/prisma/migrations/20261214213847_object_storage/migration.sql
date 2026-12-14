-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "storageKey" TEXT,
ALTER COLUMN "bytes" DROP NOT NULL;
