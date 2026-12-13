import type { Logger } from "./app.ts";

export interface Mailer {
  /** Sends a login code. Throws MailError if the message could not be sent. */
  sendLoginCode(to: string, code: string): Promise<void>;
}

export class MailError extends Error {}

export const CODE_TTL_MINUTES = 10;

export function loginCodeMessage(code: string): { subject: string; text: string; html: string } {
  const subject = `קוד הכניסה שלך ל-LabTrack: ${code}`;
  const text = [
    `קוד הכניסה שלך ל-LabTrack הוא ${code}.`,
    `הקוד בתוקף ${CODE_TTL_MINUTES} דקות, ואפשר להשתמש בו פעם אחת.`,
    "אם לא ביקשת להיכנס, אפשר להתעלם מהמייל הזה.",
  ].join("\n");
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6">
<p>קוד הכניסה שלך ל-LabTrack:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:6px" dir="ltr">${code}</p>
<p>הקוד בתוקף ${CODE_TTL_MINUTES} דקות, ואפשר להשתמש בו פעם אחת.</p>
<p style="color:#666">אם לא ביקשת להיכנס, אפשר להתעלם מהמייל הזה.</p>
</div>`;
  return { subject, text, html };
}

/** For local runs and CI only: writes the code to the log instead of sending it. */
export class LogMailer implements Mailer {
  private readonly log: Logger;
  constructor(log: Logger) {
    this.log = log;
  }
  async sendLoginCode(to: string, code: string): Promise<void> {
    this.log({
      time: new Date().toISOString(),
      level: "warn",
      service: "auth-service",
      msg: "dev mail: login code",
      to,
      code,
    });
  }
}

/** Amazon SES. Credentials come from the server's IAM role. */
export class SesMailer implements Mailer {
  private readonly from: string;
  private readonly region: string;
  private client: Promise<{ send: (to: string, code: string) => Promise<void> }> | undefined;

  constructor(from: string, region: string) {
    this.from = from;
    this.region = region;
  }

  private load() {
    this.client ??= import("@aws-sdk/client-sesv2").then(({ SESv2Client, SendEmailCommand }) => {
      const ses = new SESv2Client({ region: this.region });
      return {
        send: async (to: string, code: string) => {
          const message = loginCodeMessage(code);
          await ses.send(
            new SendEmailCommand({
              FromEmailAddress: `LabTrack <${this.from}>`,
              Destination: { ToAddresses: [to] },
              Content: {
                Simple: {
                  Subject: { Data: message.subject, Charset: "UTF-8" },
                  Body: {
                    Text: { Data: message.text, Charset: "UTF-8" },
                    Html: { Data: message.html, Charset: "UTF-8" },
                  },
                },
              },
            }),
          );
        },
      };
    });
    return this.client;
  }

  async sendLoginCode(to: string, code: string): Promise<void> {
    const client = await this.load();
    try {
      await client.send(to, code);
    } catch (error) {
      throw new MailError(error instanceof Error ? error.name : "send_failed");
    }
  }
}
