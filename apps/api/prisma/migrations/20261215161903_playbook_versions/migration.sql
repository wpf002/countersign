-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "playbookVersion" TEXT;

-- CreateTable
CREATE TABLE "PlaybookVersion" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "clauses" JSONB NOT NULL,
    "limits" JSONB NOT NULL,
    "note" TEXT NOT NULL,
    "evaluation" JSONB,
    "publishedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlaybookVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlaybookVersion_number_key" ON "PlaybookVersion"("number");
