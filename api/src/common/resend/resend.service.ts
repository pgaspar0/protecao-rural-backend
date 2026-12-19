import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';

/**
 * Envio de email pelo Resend. Opcional: sem RESEND_API_KEY a API arranca na mesma
 * e o envio é ignorado com um aviso (a caixa de notificações simulada continua a funcionar).
 */
@Injectable()
export class ResendService {
    private readonly logger = new Logger(ResendService.name);
    protected resendInstance: Resend | null;

    constructor() {
        const apiKey = process.env.RESEND_API_KEY;
        this.resendInstance = apiKey ? new Resend(apiKey) : null;
        if (!this.resendInstance) {
            this.logger.warn('RESEND_API_KEY não configurada: emails desactivados.');
        }
    }

    async sendEmail(to: string | null | undefined, message: string, subject = 'Nossa Protecção Rural') {
        if (!this.resendInstance || !to) {
            return;
        }
        await this.resendInstance.emails.send({
            from: 'Nossa Seguro <no-reply@hellena.app>',
            to,
            subject,
            html: message,
        });
    }
}
