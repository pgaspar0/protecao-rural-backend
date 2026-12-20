import { Injectable, Logger } from '@nestjs/common';

/**
 * SMS real via TelcoSMS. Sem TELCOSMS_API_KEY (desenvolvimento, testes, demo offline) o envio é
 * ignorado com um aviso: a mensagem continua na caixa de notificações simulada (porta de notificação).
 * Um envio falhado nunca deita abaixo o pedido nem o processo (o chamador pode não fazer `await`).
 */
@Injectable()
export class TelcoSmsService {
  private readonly logger = new Logger(TelcoSmsService.name);

  async sendSms(to: string, message: string): Promise<unknown | null> {
    const apiKey = process.env.TELCOSMS_API_KEY;
    if (!apiKey) {
      this.logger.warn('TELCOSMS_API_KEY não definida: SMS não enviado (fica só na caixa simulada).');
      return null;
    }

    try {
      const res = await fetch('https://apps.telcosms.co.ao/api/v1/sms/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': apiKey,
        },
        body: JSON.stringify({
          to,
          message,
          senderId: 'HELLENA',
        }),
      });
      if (!res.ok) {
        this.logger.error(`Falha ao enviar SMS: HTTP ${res.status}`);
        return null;
      }
      return await res.json();
    } catch (err) {
      this.logger.error(`Falha ao enviar SMS: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
