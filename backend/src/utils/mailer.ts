import nodemailer from 'nodemailer';

interface ResetEmailResult {
  delivered: boolean;
  devResetUrl?: string;
}

const isSmtpConfigured = (): boolean =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

export const sendPasswordResetEmail = async (
  to: string,
  name: string,
  resetUrl: string
): Promise<ResetEmailResult> => {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isSmtpConfigured()) {
    if (!isProd) {
      console.log(`\n🔑 [DEV ONLY] Password reset link for ${to}:\n   ${resetUrl}\n`);
      return { delivered: false, devResetUrl: resetUrl };
    }
    console.error('❌ SMTP is not configured in production; password reset email was not sent.');
    return { delivered: false };
  }

  const port = Number(process.env.SMTP_PORT || 587);
  const secure = port === 465;

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const from = process.env.EMAIL_FROM || process.env.SMTP_USER!;

  await transporter.sendMail({
    from,
    to,
    subject: 'STUDARA – Reset Your Password',
    text: `Hi ${name || 'Student'},\n\nYou requested a password reset for your STUDARA account.\n\nOpen this link within 15 minutes to set a new password:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #0a0202; color: #ffffff; border-radius: 12px; border: 1px solid #3f1010;">
        <h2 style="color: #ef4444; margin-top: 0;">STUDARA Password Reset</h2>
        <p>Hi ${escapeHtml(name || 'Student')},</p>
        <p>We received a request to reset your password. This link expires in <strong>15 minutes</strong>.</p>
        <p style="margin: 24px 0;">
          <a href="${resetUrl}" style="display: inline-block; padding: 12px 24px; background: #dc2626; color: #ffffff; text-decoration: none; border-radius: 9999px; font-weight: 600;">
            Reset Password
          </a>
        </p>
        <p style="font-size: 12px; color: #9ca3af;">If the button does not work, copy and paste this link:<br/>${resetUrl}</p>
        <p style="font-size: 12px; color: #9ca3af; margin-bottom: 0;">If you did not request this, please ignore this email.</p>
      </div>
    `,
  });

  return { delivered: true };
};

const escapeHtml = (input: string): string =>
  input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
