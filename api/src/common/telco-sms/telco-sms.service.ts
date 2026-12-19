import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class TelcoSmsService {
    private readonly logger = new Logger(TelcoSmsService.name);

    async sendSms(to: string, message: string) {
        const apiKey = process.env.TELCOSMS_API_KEY;

        if (!apiKey) {
            // Opcional: sem chave, o SMS fica só na caixa simulada (NotificationExternalPort).
            this.logger.warn('TELCOSMS_API_KEY não configurada: SMS real não enviado.');
            return null;
        }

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
            throw new Error(`Falha ao enviar SMS: HTTP ${res.status}`);
        }
        return res.json();
    }
}
