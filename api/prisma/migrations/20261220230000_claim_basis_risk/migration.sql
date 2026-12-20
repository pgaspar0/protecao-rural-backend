-- Risco de base (RN-88): resultado da estação vizinha em cada pagamento calculado e novo motivo de excepção.
ALTER TYPE "ExceptionReason" ADD VALUE 'RISCO_DE_BASE';

ALTER TABLE "Claim" ADD COLUMN "neighbourStationId" TEXT,
ADD COLUMN "neighbourRainfallMm" DECIMAL(10,1),
ADD COLUMN "neighbourPayoutPct" DECIMAL(6,2),
ADD COLUMN "basisRiskQuadrant" TEXT;
