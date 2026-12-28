/**
 * @file telegramSender.ts
 * @description Conector opcional y desacoplado para enviar Faro Diario vía Telegram Bot API.
 * Sin costo por mensaje; si TELEGRAM_BOT_TOKEN o chatId no están configurados, omite sin bloquear.
 */

export interface TelegramSendResult {
  sent: boolean;
  skipped?: boolean;
  messageId?: number;
  reason?: string;
}

function escapeTelegramHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Envía un mensaje diario de Faro Biográfico a un chat de Telegram.
 */
export async function sendDailyTelegramMessage(params: {
  chatId?: string | null;
  userName: string;
  fecha: string;
  summaryText: string;
  appLink: string;
  audioUrl?: string | null;
}): Promise<TelegramSendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const targetChatId = String(
    params.chatId || process.env.TELEGRAM_DEFAULT_CHAT_ID || '',
  ).trim();

  if (!token) {
    return {
      sent: false,
      skipped: true,
      reason: 'TELEGRAM_BOT_TOKEN no configurado.',
    };
  }

  if (!targetChatId) {
    return {
      sent: false,
      skipped: true,
      reason: 'El usuario no tiene telegram_chat_id configurado.',
    };
  }

  const snippet = escapeTelegramHtml(params.summaryText.slice(0, 1200));
  const safeName = escapeTelegramHtml(params.userName || 'Viajero');
  const safeFecha = escapeTelegramHtml(params.fecha);
  const safeLink = escapeTelegramHtml(params.appLink);

  const message =
    `<b>Faro Diario — ${safeFecha}</b>\n\n` +
    `Buenos días, ${safeName}.\n\n` +
    `${snippet}\n\n` +
    `<a href="${safeLink}">Abrir mi Faro de hoy</a>` +
    (params.audioUrl ? ` • <a href="${escapeTelegramHtml(params.audioUrl)}">Escuchar audio</a>` : '');

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: targetChatId,
        text: message,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return {
        sent: false,
        reason: `Telegram HTTP ${res.status}: ${data?.description || JSON.stringify(data)}`,
      };
    }

    return {
      sent: true,
      messageId: data?.result?.message_id,
    };
  } catch (err: any) {
    return {
      sent: false,
      reason: err?.message || String(err),
    };
  }
}
