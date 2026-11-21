-- Enable PostGIS extension
CREATE EXTENSION IF NOT EXISTS postgis;

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CLIENT', 'MANAGER', 'OPERATOR');

-- CreateEnum
CREATE TYPE "ClimateZoneCode" AS ENUM ('R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7');

-- CreateEnum
CREATE TYPE "ProductVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SettlementModel" AS ENUM ('PARAMETRIC_AUTOMATIC', 'HYBRID_REMOTE_SENSING', 'TRADITIONAL_INDEMNITY');

-- CreateEnum
CREATE TYPE "CampaignMode" AS ENUM ('PRODUCTION', 'REPLAY');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('ACTIVE', 'ACCEPTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('PENDENTE_PAGAMENTO', 'ACTIVA', 'ENCERRADA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "SponsorReceivableStatus" AS ENUM ('A_RECEBER', 'RECEBIDO', 'NAO_APLICAVEL');

-- CreateEnum
CREATE TYPE "DataSourceRole" AS ENUM ('ANCHOR', 'DECISION', 'CONFIRMATION', 'EVIDENCE');

-- CreateEnum
CREATE TYPE "ObservationVariable" AS ENUM ('PRECIP_MM', 'NDVI', 'SOIL_MOISTURE', 'TMAX_C', 'SPI_3');

-- CreateEnum
CREATE TYPE "QualityFlag" AS ENUM ('VALID', 'INVALID', 'SIMULATED');

-- CreateEnum
CREATE TYPE "SettlementPhase" AS ENUM ('ADVANCE', 'FINAL_SETTLEMENT', 'MANUAL_CLAIM');

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('APROVADO', 'EM_ANALISE', 'REJEITADO', 'PAGO');

-- CreateEnum
CREATE TYPE "SeverityLabel" AS ENUM ('SEM_EVENTO', 'LEVE', 'MODERADA', 'SEVERA', 'MAXIMA');

-- CreateEnum
CREATE TYPE "ExceptionReason" AS ENUM ('DADOS_INSUFICIENTES', 'FONTE_INDISPONIVEL', 'CONFLITO_FONTES', 'LIMITE_CARTEIRA', 'RECLAMACAO', 'SEGUNDA_OPINIAO');

-- CreateEnum
CREATE TYPE "ExceptionStatus" AS ENUM ('ABERTA', 'AGUARDANDO_DADOS', 'APROVADA', 'RECUSADA');

-- CreateEnum
CREATE TYPE "PaymentChannel" AS ENUM ('UNITEL_MONEY', 'BANK_TRANSFER', 'SIMULATED_PAY');

-- CreateEnum
CREATE TYPE "PaymentOrderStatus" AS ENUM ('PENDENTE', 'ENVIADO', 'CONFIRMADO', 'FALHADO');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('SMS', 'IN_APP', 'USSD');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('SENT', 'SIMULATED');

-- CreateEnum
CREATE TYPE "ClockMode" AS ENUM ('REAL', 'SIMULATED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "documentId" TEXT,
    "passwordHash" TEXT,
    "cooperativeName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Farm" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "municipality" TEXT NOT NULL,
    "climateZone" "ClimateZoneCode" NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "pixelId" TEXT NOT NULL,
    "nearestInametStationId" TEXT NOT NULL,
    "declaredAreaHa" DECIMAL(10,2) NOT NULL,
    "declaredCrop" TEXT NOT NULL,
    "ggpenEstimatedAreaHa" DECIMAL(10,2),
    "ggpenCropType" TEXT,
    "ggpenLandUseClass" TEXT,
    "ggpenNdviBaseline" DECIMAL(5,3),
    "ggpenNdviTier" TEXT,
    "slopePct" DECIMAL(5,2),
    "elevationM" DECIMAL(7,1),
    "drainageClass" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Farm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isPilot" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductVersion" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ProductVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "settlementModel" "SettlementModel" NOT NULL DEFAULT 'PARAMETRIC_AUTOMATIC',
    "configJson" JSONB NOT NULL,
    "termsText" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "productVersionId" TEXT NOT NULL,
    "campaignMode" "CampaignMode" NOT NULL DEFAULT 'PRODUCTION',
    "season" TEXT NOT NULL,
    "capitalKz" INTEGER NOT NULL,
    "pureRatePct" DECIMAL(6,2) NOT NULL,
    "commercialRatePct" DECIMAL(6,2) NOT NULL,
    "finalRatePct" DECIMAL(6,2) NOT NULL,
    "totalPremiumKz" INTEGER NOT NULL,
    "sponsorShareKz" INTEGER NOT NULL,
    "farmerShareKz" INTEGER NOT NULL,
    "subsidyPct" DECIMAL(6,2) NOT NULL,
    "triggerT" DECIMAL(8,1) NOT NULL,
    "exitE" DECIMAL(8,1) NOT NULL,
    "historicalTriggerCount" INTEGER NOT NULL,
    "historicalTotalYears" INTEGER NOT NULL,
    "severityTableJson" JSONB NOT NULL,
    "explanationJson" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Policy" (
    "id" TEXT NOT NULL,
    "policyNumber" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "productVersionId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "campaignMode" "CampaignMode" NOT NULL DEFAULT 'PRODUCTION',
    "season" TEXT NOT NULL,
    "status" "PolicyStatus" NOT NULL DEFAULT 'PENDENTE_PAGAMENTO',
    "capitalKz" INTEGER NOT NULL,
    "farmerShareKz" INTEGER NOT NULL,
    "sponsorShareKz" INTEGER NOT NULL,
    "sponsorReceivableStatus" "SponsorReceivableStatus" NOT NULL DEFAULT 'A_RECEBER',
    "acceptedAt" TIMESTAMP(3),
    "acceptedTermsVersion" TEXT,
    "issuedAt" TIMESTAMP(3),
    "externalIssuanceRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataSource" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "role" "DataSourceRole" NOT NULL,
    "waitDaysParam" INTEGER NOT NULL DEFAULT 0,
    "licenseNote" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastIngestedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Observation" (
    "id" TEXT NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "datasetVersion" TEXT NOT NULL,
    "pixelId" TEXT NOT NULL,
    "stationId" TEXT,
    "observedDate" DATE NOT NULL,
    "variable" "ObservationVariable" NOT NULL,
    "valueDecimal" DECIMAL(12,4) NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'mm',
    "qualityFlag" "QualityFlag" NOT NULL,
    "rawFileRef" TEXT,
    "rawFileSha256" TEXT NOT NULL,
    "ingestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IndexReading" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "windowId" TEXT NOT NULL,
    "asOfDate" DATE NOT NULL,
    "dekadIndex" INTEGER NOT NULL,
    "accumulatedMm" DECIMAL(10,1) NOT NULL,
    "normalToDateMm" DECIMAL(10,1) NOT NULL,
    "p95RemainingMm" DECIMAL(10,1),
    "validDays" INTEGER NOT NULL,
    "totalDays" INTEGER NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "campaignMode" "CampaignMode" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IndexReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Claim" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "windowId" TEXT NOT NULL,
    "settlementPhase" "SettlementPhase" NOT NULL,
    "dekadKey" TEXT NOT NULL,
    "campaignMode" "CampaignMode" NOT NULL,
    "status" "ClaimStatus" NOT NULL,
    "ruleCode" TEXT NOT NULL,
    "decisionSourceCode" TEXT NOT NULL,
    "decisionRainfallMm" DECIMAL(10,1) NOT NULL,
    "confirmationSourceCode" TEXT,
    "confirmationRainfallMm" DECIMAL(10,1),
    "payoutPct" DECIMAL(6,2) NOT NULL,
    "indemnityKz" INTEGER NOT NULL,
    "alreadyPaidAdvanceKz" INTEGER NOT NULL DEFAULT 0,
    "netPayableKz" INTEGER NOT NULL,
    "severityLabel" "SeverityLabel" NOT NULL,
    "explanationJson" JSONB NOT NULL,
    "receiptJson" JSONB NOT NULL,
    "receiptHash" TEXT NOT NULL,
    "evaluatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExceptionCase" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "claimId" TEXT,
    "reason" "ExceptionReason" NOT NULL,
    "status" "ExceptionStatus" NOT NULL DEFAULT 'ABERTA',
    "evidenceJson" JSONB NOT NULL,
    "operatorId" TEXT,
    "chosenSourceCode" TEXT,
    "justification" TEXT,
    "deadlineAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExceptionCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentOrder" (
    "id" TEXT NOT NULL,
    "claimId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "amountKz" INTEGER NOT NULL,
    "channel" "PaymentChannel" NOT NULL,
    "status" "PaymentOrderStatus" NOT NULL DEFAULT 'PENDENTE',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "referenceCode" TEXT NOT NULL,
    "externalPaymentRef" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "policyId" TEXT,
    "channel" "NotificationChannel" NOT NULL,
    "phoneNumber" TEXT,
    "messageType" TEXT NOT NULL,
    "summaryText" TEXT NOT NULL,
    "payloadJson" JSONB,
    "status" "NotificationStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" BIGSERIAL NOT NULL,
    "actorId" TEXT,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "ruleCode" TEXT,
    "payloadJson" JSONB NOT NULL,
    "prevHash" TEXT NOT NULL,
    "entryHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemClockState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "mode" "ClockMode" NOT NULL DEFAULT 'REAL',
    "simulatedNowIso" TEXT,
    "replaySeason" TEXT,
    "replayActive" BOOLEAN NOT NULL DEFAULT false,
    "injectedFailuresJson" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemClockState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE INDEX "User_role_idx" ON "User"("role");
CREATE INDEX "User_documentId_idx" ON "User"("documentId");

-- CreateIndex
CREATE INDEX "Farm_ownerId_idx" ON "Farm"("ownerId");
CREATE INDEX "Farm_province_municipality_idx" ON "Farm"("province", "municipality");
CREATE INDEX "Farm_pixelId_idx" ON "Farm"("pixelId");

-- PostGIS spatial GIST index on Farm(lon, lat) in WGS84 (SRID 4326)
CREATE INDEX "Farm_location_gist_idx"
  ON "Farm"
  USING GIST (ST_SetSRID(ST_MakePoint("lon", "lat"), 4326));

-- CreateIndex
CREATE UNIQUE INDEX "Product_code_key" ON "Product"("code");

-- CreateIndex
CREATE INDEX "ProductVersion_status_idx" ON "ProductVersion"("status");
CREATE UNIQUE INDEX "ProductVersion_productId_version_key" ON "ProductVersion"("productId", "version");

-- CreateIndex
CREATE INDEX "Quote_userId_expiresAt_idx" ON "Quote"("userId", "expiresAt");
CREATE INDEX "Quote_farmId_campaignMode_idx" ON "Quote"("farmId", "campaignMode");

-- CreateIndex
CREATE UNIQUE INDEX "Policy_policyNumber_key" ON "Policy"("policyNumber");
CREATE UNIQUE INDEX "Policy_quoteId_key" ON "Policy"("quoteId");
CREATE INDEX "Policy_farmId_productVersionId_season_campaignMode_idx" ON "Policy"("farmId", "productVersionId", "season", "campaignMode");
CREATE INDEX "Policy_status_campaignMode_idx" ON "Policy"("status", "campaignMode");
CREATE INDEX "Policy_userId_idx" ON "Policy"("userId");

-- Partial unique index on Policy enforcing RN-05 (one non-cancelled policy per farm/productVersion/season/campaignMode)
CREATE UNIQUE INDEX "Policy_farm_productVersion_season_mode_active_uidx"
  ON "Policy" ("farmId", "productVersionId", "season", "campaignMode")
  WHERE "status" != 'CANCELADA';

-- CreateIndex
CREATE UNIQUE INDEX "DataSource_code_key" ON "DataSource"("code");
CREATE INDEX "DataSource_priority_idx" ON "DataSource"("priority");

-- CreateIndex
CREATE INDEX "Observation_pixelId_observedDate_sourceCode_variable_idx" ON "Observation"("pixelId", "observedDate", "sourceCode", "variable");
CREATE UNIQUE INDEX "Observation_sourceCode_datasetVersion_pixelId_observedDate__key" ON "Observation"("sourceCode", "datasetVersion", "pixelId", "observedDate", "variable");

-- CreateIndex
CREATE INDEX "IndexReading_policyId_campaignMode_idx" ON "IndexReading"("policyId", "campaignMode");
CREATE UNIQUE INDEX "IndexReading_policyId_windowId_asOfDate_sourceCode_key" ON "IndexReading"("policyId", "windowId", "asOfDate", "sourceCode");

-- CreateIndex
CREATE INDEX "Claim_status_campaignMode_idx" ON "Claim"("status", "campaignMode");
CREATE UNIQUE INDEX "Claim_policyId_windowId_settlementPhase_dekadKey_key" ON "Claim"("policyId", "windowId", "settlementPhase", "dekadKey");

-- CreateIndex
CREATE INDEX "ExceptionCase_status_reason_idx" ON "ExceptionCase"("status", "reason");
CREATE INDEX "ExceptionCase_policyId_idx" ON "ExceptionCase"("policyId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentOrder_claimId_key" ON "PaymentOrder"("claimId");
CREATE UNIQUE INDEX "PaymentOrder_referenceCode_key" ON "PaymentOrder"("referenceCode");
CREATE INDEX "PaymentOrder_status_policyId_idx" ON "PaymentOrder"("status", "policyId");

-- CreateIndex
CREATE INDEX "Notification_phoneNumber_createdAt_idx" ON "Notification"("phoneNumber", "createdAt");
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_createdAt_idx" ON "AuditLog"("entityType", "createdAt");
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- AddForeignKey
ALTER TABLE "Farm" ADD CONSTRAINT "Farm_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_productVersionId_fkey" FOREIGN KEY ("productVersionId") REFERENCES "ProductVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_productVersionId_fkey" FOREIGN KEY ("productVersionId") REFERENCES "ProductVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Observation" ADD CONSTRAINT "Observation_sourceCode_fkey" FOREIGN KEY ("sourceCode") REFERENCES "DataSource"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IndexReading" ADD CONSTRAINT "IndexReading_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExceptionCase" ADD CONSTRAINT "ExceptionCase_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExceptionCase" ADD CONSTRAINT "ExceptionCase_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ExceptionCase" ADD CONSTRAINT "ExceptionCase_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentOrder" ADD CONSTRAINT "PaymentOrder_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentOrder" ADD CONSTRAINT "PaymentOrder_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
