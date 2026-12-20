-- KYC da propriedade da lavra (simulado, RN-97). Lavras antigas ficam EM_ANALISE (sem documento declarado).
CREATE TYPE "LandRelation" AS ENUM ('DONO', 'ARRENDATARIO', 'AUTORIZADO');
CREATE TYPE "LandDocType" AS ENUM ('TITULO_CONCESSAO', 'DECLARACAO_ADMINISTRACAO', 'DECLARACAO_AUTORIDADE_TRADICIONAL', 'CONTRATO_ARRENDAMENTO');
CREATE TYPE "FarmKycStatus" AS ENUM ('VERIFICADA', 'EM_ANALISE', 'RECUSADA');

ALTER TABLE "Farm"
  ADD COLUMN "landRelation" "LandRelation",
  ADD COLUMN "landDocType" "LandDocType",
  ADD COLUMN "landDocNumber" TEXT,
  ADD COLUMN "landHolderName" TEXT,
  ADD COLUMN "landHolderDocument" TEXT,
  ADD COLUMN "landPhotoAttached" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "kycStatus" "FarmKycStatus" NOT NULL DEFAULT 'EM_ANALISE',
  ADD COLUMN "kycReason" TEXT,
  ADD COLUMN "kycCheckedAt" TIMESTAMP(3);

CREATE INDEX "Farm_landDocType_landDocNumber_idx" ON "Farm"("landDocType", "landDocNumber");
CREATE INDEX "Farm_kycStatus_idx" ON "Farm"("kycStatus");
