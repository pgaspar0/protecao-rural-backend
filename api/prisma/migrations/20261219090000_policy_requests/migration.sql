CREATE TYPE "PolicyRequestStatus" AS ENUM ('PENDENTE', 'EM_ATENDIMENTO', 'CONCLUIDO', 'REJEITADO');

CREATE TABLE "PolicyRequest" (
  "id" TEXT NOT NULL,
  "ni" TEXT NOT NULL,
  "phoneNumber" TEXT NOT NULL,
  "insuranceValue" INTEGER NOT NULL,
  "customerName" TEXT,
  "source" TEXT NOT NULL DEFAULT 'USSD',
  "status" "PolicyRequestStatus" NOT NULL DEFAULT 'PENDENTE',
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PolicyRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PolicyRequest_status_createdAt_idx" ON "PolicyRequest"("status", "createdAt");
CREATE INDEX "PolicyRequest_ni_idx" ON "PolicyRequest"("ni");
CREATE INDEX "PolicyRequest_phoneNumber_idx" ON "PolicyRequest"("phoneNumber");

ALTER TABLE "PolicyRequest" ADD COLUMN "angofindData" JSONB;
