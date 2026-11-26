import nodemailer from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Anything that can send a mail. Tests use `memoryMailer`; development uses Mailpit; production uses Gmail. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export function smtpMailer(options: {
  host: string;
  port: number;
  from: string;
  user?: string;
  pass?: string;
}): Mailer {
  const transport = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.port === 465,
    auth: options.user ? { user: options.user, pass: options.pass ?? "" } : undefined,
  });
  return {
    async send(mail) {
      await transport.sendMail({ from: options.from, ...mail });
    },
  };
}

/** The mailer the settings describe (SMTP_HOST, SMTP_PORT, MAIL_FROM, SMTP_USER, SMTP_PASSWORD), or none. */
export function mailerFromEnv(): Mailer | undefined {
  if (!process.env.SMTP_HOST) return undefined;
  return smtpMailer({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 1025),
    from: process.env.MAIL_FROM ?? "UnitKeeper <no-reply@unitkeeper.test>",
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  });
}

/** Collects mails in memory so tests can check exactly what would have been sent. */
export function memoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(mail) {
      sent.push(mail);
    },
  };
}
