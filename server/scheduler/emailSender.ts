/**
 * @file emailSender.ts
 * @description Envío de resumen diario por correo electrónico como respaldo confiable
 * para Faro Diario. Soporta Resend (`RESEND_API_KEY`) o Brevo (`BREVO_API_KEY`) vía fetch.
 */

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
  provider?: 'resend' | 'brevo';
  messageId?: string;
  reason?: string;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDailyEmailHtml(params: {
  userName: string;
  fecha: string;
  summaryText: string;
  appLink: string;
  audioUrl?: string | null;
}): string {
  const safeName = escapeHtml(params.userName || 'Viajero');
  const safeFecha = escapeHtml(params.fecha);
  const safeSummary = escapeHtml(params.summaryText).replace(/\n/g, '<br/>');
  const safeAppLink = escapeHtml(params.appLink);
  const safeAudioUrl = params.audioUrl ? escapeHtml(params.audioUrl) : '';

  return `
  <div style="background-color:#0c0a09;color:#e7e5e4;font-family:'Plus Jakarta Sans',Arial,sans-serif;padding:32px 16px;">
    <div style="max-width:560px;margin:0 auto;background-color:#1c1917;border:1px solid #292524;border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px 0;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#f59e0b;font-weight:700;">
        Faro Biográfico • ${safeFecha}
      </p>
      <h1 style="margin:0 0 16px 0;font-size:20px;color:#fafaf9;font-family:Georgia,serif;">
        Tu Faro Diario está listo, ${safeName}
      </h1>
      <p style="margin:0 0 20px 0;font-size:14px;line-height:1.65;color:#d6d3d1;">
        ${safeSummary}
      </p>
      <div style="margin:24px 0;">
        <a href="${safeAppLink}" style="display:inline-block;background-color:#f59e0b;color:#0c0a09;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;">
          Abrir mi Faro de hoy
        </a>
        ${
          safeAudioUrl
            ? `<a href="${safeAudioUrl}" style="display:inline-block;margin-left:10px;background-color:#292524;color:#fde68a;border:1px solid #44403c;text-decoration:none;font-weight:600;font-size:13px;padding:11px 18px;border-radius:10px;">Escuchar audio</a>`
            : ''
        }
      </div>
      <hr style="border:none;border-top:1px solid #292524;margin:24px 0 14px 0;" />
      <p style="margin:0;font-size:12px;color:#a8a29e;line-height:1.5;">
        Recibes este correo porque tienes activo el respaldo por correo de Faro Diario. Puedes ajustar o pausar tus canales en cualquier momento desde la sección de Tránsitos en farobiografico.com.
      </p>
    </div>
  </div>`;
}

/**
 * Envía el resumen diario de Faro Biográfico por correo electrónico.
 */
export async function sendDailyFaroEmail(params: {
  toEmail?: string | null;
  userName: string;
  fecha: string;
  summaryText: string;
  appLink: string;
  audioUrl?: string | null;
}): Promise<EmailSendResult> {
  const to = String(params.toEmail || '').trim().toLowerCase();
  if (!to || !to.includes('@')) {
    return { sent: false, skipped: true, reason: 'El usuario no tiene correo válido.' };
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  const fromAddress =
    process.env.EMAIL_FROM?.trim() || 'Faro Biográfico <faro@farobiografico.com>';
  const subject = `Faro Diario (${params.fecha}) — Tu lectura de tránsitos`;
  const html = buildDailyEmailHtml(params);
  const text =
    `Faro Biográfico — ${params.fecha}\n\n` +
    `Hola ${params.userName},\n\n` +
    `${params.summaryText}\n\n` +
    `Abrir tu Faro de hoy: ${params.appLink}\n` +
    (params.audioUrl ? `Escuchar audio: ${params.audioUrl}\n` : '');

  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [to],
          subject,
          html,
          text,
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = `Resend HTTP ${res.status}: ${data?.message || JSON.stringify(data)}`;
        console.warn('[EmailSender]', reason, { to, fromAddress });
        return {
          sent: false,
          provider: 'resend',
          reason,
        };
      }
      return { sent: true, provider: 'resend', messageId: data?.id };
    } catch (err: any) {
      const reason = err?.message || String(err);
      console.warn('[EmailSender] Excepción en Resend:', reason);
      return { sent: false, provider: 'resend', reason };
    }
  }

  if (brevoKey) {
    try {
      const senderEmailMatch = fromAddress.match(/<([^>]+)>/);
      const senderEmail = senderEmailMatch ? senderEmailMatch[1] : fromAddress;
      const senderName = senderEmailMatch
        ? fromAddress.replace(/<[^>]+>/, '').trim() || 'Faro Biográfico'
        : 'Faro Biográfico';

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: to, name: params.userName }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = `Brevo HTTP ${res.status}: ${data?.message || JSON.stringify(data)}`;
        console.warn('[EmailSender]', reason, { to, senderEmail });
        return {
          sent: false,
          provider: 'brevo',
          reason,
        };
      }
      return { sent: true, provider: 'brevo', messageId: data?.messageId };
    } catch (err: any) {
      const reason = err?.message || String(err);
      console.warn('[EmailSender] Excepción en Brevo:', reason);
      return { sent: false, provider: 'brevo', reason };
    }
  }

  const reason = 'RESEND_API_KEY o BREVO_API_KEY no configurados en el servidor.';
  console.warn('[EmailSender]', reason);
  return {
    sent: false,
    skipped: true,
    reason,
  };
}
