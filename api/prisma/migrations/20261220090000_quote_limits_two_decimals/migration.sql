-- Anexo A.5: limites em % da normal dão mm com 2 casas (ex.: 75% de 737,0 = 552,75 mm).
-- Com 1 casa a cotação mostrava 552,8 enquanto a tabela de escalões e o cálculo diziam 552,75.
-- Só alarga o tipo: os valores existentes ficam iguais.
ALTER TABLE "Quote" ALTER COLUMN "triggerT" TYPE DECIMAL(10,2);
ALTER TABLE "Quote" ALTER COLUMN "exitE" TYPE DECIMAL(10,2);
