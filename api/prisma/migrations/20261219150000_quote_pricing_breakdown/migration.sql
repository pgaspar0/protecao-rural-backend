-- Anexo A.3 (R14–R20): decomposição do prémio em 4 camadas, gravada em cada cotação.
ALTER TABLE "Quote" ADD COLUMN "pricingBreakdownJson" JSONB;
