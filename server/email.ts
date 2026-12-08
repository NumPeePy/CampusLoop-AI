import { isProductionMode } from './security.ts';

export interface OutboundEmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSendResult {
  accepted: boolean;
  externalDelivered: boolean;
  provider: string;
}

export interface EmailProvider {
  readonly name: string;
  readonly isExternalConfigured: boolean;
  send(message: OutboundEmailMessage): Promise<EmailSendResult>;
}

class WebhookEmailProvider implements EmailProvider {
  readonly name = 'webhook-relay';
  readonly isExternalConfigured = true;
  private readonly webhookUrl: string;
  private readonly token: string;

  constructor(webhookUrl: string, token: string) {
    this.webhookUrl = webhookUrl;
    this.token = token;
  }

  async send(message: OutboundEmailMessage): Promise<EmailSendResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: JSON.stringify({
          to: message.to,
          subject: message.subject,
          text: message.text,
        }),
        signal: controller.signal,
      });
      return {
        accepted: res.ok,
        externalDelivered: res.ok,
        provider: this.name,
      };
    } catch (err) {
      console.error('[EmailProvider] Delivery request failed:', err instanceof Error ? err.message : err);
      return {
        accepted: false,
        externalDelivered: false,
        provider: this.name,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

class ConsoleEmailProvider implements EmailProvider {
  readonly name = 'console-dev';
  readonly isExternalConfigured = false;

  async send(message: OutboundEmailMessage): Promise<EmailSendResult> {
    if (!isProductionMode() && process.env.CAMPUSLOOP_LOG_DEV_EMAIL === 'true') {
      console.info(`[Dev Email] To: ${message.to} | Subject: ${message.subject}\n${message.text}`);
    }
    return {
      accepted: true,
      externalDelivered: false,
      provider: this.name,
    };
  }
}

export function getEmailProvider(): EmailProvider {
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const parsed = new URL(webhookUrl);
      if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && !isProductionMode())) {
        return new WebhookEmailProvider(webhookUrl, process.env.EMAIL_WEBHOOK_TOKEN?.trim() ?? '');
      }
    } catch {
      // Fall back safely if malformed URL
    }
  }
  return new ConsoleEmailProvider();
}

export async function sendVerificationOtpEmail(
  email: string,
  fullName: string,
  otp: string
): Promise<EmailSendResult> {
  const provider = getEmailProvider();
  return provider.send({
    to: email,
    subject: 'CampusLoop AI — Email Verification Code',
    text: `Hello ${fullName},\n\nYour CampusLoop AI verification code is: ${otp}\nThis code expires in 15 minutes and can only be used once.\n\nIf you did not request this code, ignore this message.`,
  });
}

export async function sendPasswordResetEmail(
  email: string,
  fullName: string,
  code: string
): Promise<EmailSendResult> {
  const provider = getEmailProvider();
  return provider.send({
    to: email,
    subject: 'CampusLoop AI — Password Reset Code',
    text: `Hello ${fullName},\n\nYour CampusLoop AI password reset code is: ${code}\nThis code expires in 15 minutes and can only be used once.\n\nIf you did not request a reset, ignore this message.`,
  });
}
