import { Injectable } from '@nestjs/common';

@Injectable()
export class TelcoSmsService {

    async sendSms(to: string, message: string) {
        const apiKey = process.env.TELCOSMS_API_KEY;

        if (!apiKey) {
            throw new Error('TELCOSMS_API_KEY nao configurada.');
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
