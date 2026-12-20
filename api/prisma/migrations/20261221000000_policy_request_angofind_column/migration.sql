-- A coluna foi acrescentada à migração 20261219090000_policy_requests depois de esta já ter sido aplicada
-- em produção; o migrate deploy não volta a correr migrações aplicadas, por isso a coluna faltava lá (P2022).
-- Idempotente: nas bases criadas depois (que já a têm) não faz nada.
ALTER TABLE "PolicyRequest" ADD COLUMN IF NOT EXISTS "angofindData" JSONB;
