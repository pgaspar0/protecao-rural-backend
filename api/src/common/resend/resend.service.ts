import { Injectable } from '@nestjs/common';
import { Resend } from 'resend';

@Injectable()
export class ResendService {
    protected resendInstance: Resend;

    constructor() {
        if (!process.env.RESEND_API_KEY) {
            throw new Error('RESEND_API_KEY is not defined in environment variables');
        }
        this.resendInstance = new Resend(process.env.RESEND_API_KEY);
    }

    async sendEmail(to: string, message: string, subject = 'Nossa Protecção Rural') {
        await this.resendInstance.emails.send({
            from: 'Nossa Seguro <no-reply@hellena.app>',
            to,
            subject,
            html: message,
        });
    }
}
