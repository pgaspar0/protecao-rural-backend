import { NestExpressApplication } from '@nestjs/platform-express';

/** O AngoFind pode mandar a foto do BI em base64 no pedido USSD; 1 MB chega e o serviço descarta-a ao guardar. */
export function applyJsonBodyLimit(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: process.env.JSON_BODY_LIMIT ?? '1mb' });
}
