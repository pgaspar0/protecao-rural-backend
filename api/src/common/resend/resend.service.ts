import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';

/**
 * Email transaccional via Resend. Sem RESEND_API_KEY (desenvolvimento, testes, demo offline) o envio
 * é ignorado com um aviso, como os outros adaptadores simulados. Um envio falhado nunca deita abaixo
 * o pedido nem o processo: alguns chamadores não fazem `await` (ex.: registo de conta).
 */
@Injectable()
export class ResendService {
  private readonly logger = new Logger(ResendService.name);
  protected resendInstance: Resend | null;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;
    this.resendInstance = apiKey ? new Resend(apiKey) : null;
    if (!apiKey) {
      this.logger.warn('RESEND_API_KEY não definida: os emails não são enviados.');
    }
  }

  async sendEmail(to: string, message: string, subject = 'Nossa Protecção Rural'): Promise<boolean> {
    if (!this.resendInstance) {
      return false;
    }
    try {
      await this.resendInstance.emails.send({
        from: 'Nossa Seguro <no-reply@hellena.app>',
        to,
        subject,
        html: message,
      });
      return true;
    } catch (err) {
      this.logger.error(`Falha ao enviar email: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
