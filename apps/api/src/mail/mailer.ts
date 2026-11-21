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
