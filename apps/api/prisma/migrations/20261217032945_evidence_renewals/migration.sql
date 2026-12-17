-- CreateTable
CREATE TABLE "EvidenceRenewal" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "sourceDocumentId" TEXT NOT NULL,
    "type" "EvidenceType" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "email" TEXT,
    "stage" INTEGER NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "lastSentAt" TIMESTAMP(3) NOT NULL,
    "fulfilledAt" TIMESTAMP(3),
    "renewedDocumentId" TEXT,

    CONSTRAINT "EvidenceRenewal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EvidenceRenewal_sourceDocumentId_key" ON "EvidenceRenewal"("sourceDocumentId");

-- CreateIndex
CREATE INDEX "EvidenceRenewal_requestId_fulfilledAt_idx" ON "EvidenceRenewal"("requestId", "fulfilledAt");

-- AddForeignKey
ALTER TABLE "EvidenceRenewal" ADD CONSTRAINT "EvidenceRenewal_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "VendorRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvidenceRenewal" ADD CONSTRAINT "EvidenceRenewal_sourceDocumentId_fkey" FOREIGN KEY ("sourceDocumentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
