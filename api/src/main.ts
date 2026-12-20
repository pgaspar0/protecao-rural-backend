import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { applyJsonBodyLimit } from './common/http/body-limit';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Atrás de um proxy (Traefik do Coolify), o IP do socket é o do proxy e o limite de pedidos
  // (ThrottlerGuard) juntava todos os clientes no mesmo balde. TRUST_PROXY_HOPS=1 faz o Express
  // usar o IP que o proxy viu (último X-Forwarded-For), que o cliente não consegue falsificar.
  // Por defeito 0: sem proxy, o cabeçalho não é de confiança.
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
  }

  applyJsonBodyLimit(app);
  app.enableShutdownHooks();
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://localhost:3001')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : true,
    credentials: true,
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('NOSSA Seguros — Protecção Rural API')
    .setDescription(
      'API modular para seguro paramétrico agrícola (cotação, subscrição, monitorização climática, liquidação automática, auditoria SHA-256 e simulador histórico).',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();
