FROM node:20-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Build pure shared actuarial engine
COPY shared/package*.json /app/shared/
COPY shared/tsconfig.json /app/shared/
COPY shared/engine /app/shared/engine
WORKDIR /app/shared
RUN npm ci && npm run build

# Install & build NestJS API
WORKDIR /app/api
COPY api/package*.json /app/api/
COPY api/prisma /app/api/prisma
RUN npm install
RUN ./node_modules/.bin/prisma generate
COPY api/tsconfig*.json api/nest-cli.json /app/api/
COPY api/src /app/api/src
RUN npm run build

# Artefactos canónicos (cache, replay, ml) dentro da imagem, para correr sem montar ./data.
# Em desenvolvimento o docker-compose.yml monta ./data por cima, como antes.
COPY data/cache /app/data/cache
COPY data/ml /app/data/ml
COPY data/replay /app/data/replay

EXPOSE 3000
# Arranque: migrações, depois o seed (só upserts, pode repetir-se; desliga-se com SEED_ON_START=false)
# e por fim a API. Assim um redeploy no Coolify deixa a base pronta sem entrar na VPS.
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && if [ \"${SEED_ON_START:-true}\" = \"true\" ]; then npm run prisma:seed || echo 'Seed falhou; a API arranca na mesma.'; fi && node dist/main"]
