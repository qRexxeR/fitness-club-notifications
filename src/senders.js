import nodemailer from 'nodemailer';

const TELEGRAM_TIMEOUT_MS = 15_000;
const TELEGRAM_TEXT_LIMIT = 4_096;
const TELEGRAM_CAPTION_LIMIT = 1_024;

export class SendError extends Error {
  name = 'SendError';
}

function makeSmtpTransport(settings) {
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: settings.requireTLS,
    auth: settings.user ? { user: settings.user, pass: settings.password } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 25_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

function smtpFailure(error) {
  if (error?.code === 'EAUTH') return 'Почтовый сервер отклонил авторизацию.';
  if (error?.code === 'EENVELOPE') return 'Почтовый сервер отклонил адрес отправителя или получателя.';
  if (error?.code === 'ETIMEDOUT') return 'Почтовый сервер не ответил вовремя. Проверьте статус доставки перед повтором.';
  return 'Не удалось получить подтверждение от почтового сервера.';
}

function telegramFailure(status) {
  if (status === 400) return 'Telegram отклонил запрос. Проверьте идентификатор чата.';
  if (status === 401) return 'Telegram отклонил авторизацию бота.';
  if (status === 403) return 'Бот не может отправить сообщение в этот чат.';
  if (status === 429) return 'Telegram ограничил частоту отправки. Повторите попытку позже.';
  return 'Telegram не подтвердил приём сообщения.';
}

export function createSenders(config, { telegramFetch = fetch, smtpTransport } = {}) {
  const smtp = config.smtp ?? {};
  const telegram = config.telegram ?? {};
  let transport = smtpTransport;

  return {
    async email({ recipient, subject, message, attachment }) {
      if (!smtp.host || !smtp.from) throw new SendError('Почтовый канал не настроен.');
      transport ??= makeSmtpTransport(smtp);
      let result;
      try {
        result = await transport.sendMail({
          from: smtp.from,
          to: recipient,
          subject,
          text: message,
          attachments: attachment ? [{
            filename: attachment.filename,
            contentType: attachment.mimeType,
            content: attachment.buffer,
          }] : [],
        });
      } catch (error) {
        throw new SendError(smtpFailure(error));
      }
      if (!result?.accepted?.length) throw new SendError('Почтовый сервер не принял сообщение для этого адреса.');
      return 'Почтовый сервер принял сообщение к доставке.';
    },

    async telegram({ recipient, message, attachment }) {
      if (!/^\d+:[\w-]+$/.test(telegram.token ?? '')) throw new SendError('Канал Telegram не настроен.');

      const method = attachment ? 'sendDocument' : 'sendMessage';
      const limit = attachment ? TELEGRAM_CAPTION_LIMIT : TELEGRAM_TEXT_LIMIT;
      if ([...message].length > limit) throw new SendError(`Для этого сообщения в Telegram допустимо до ${limit} символов.`);

      let payload;
      let headers;
      if (attachment) {
        payload = new FormData();
        payload.set('chat_id', recipient);
        payload.set('caption', message);
        payload.set('document', new Blob([attachment.buffer], { type: attachment.mimeType }), attachment.filename);
      } else {
        headers = { 'content-type': 'application/json' };
        payload = JSON.stringify({ chat_id: recipient, text: message });
      }

      let response;
      let result;
      try {
        response = await telegramFetch(`https://api.telegram.org/bot${telegram.token}/${method}`, {
          method: 'POST',
          headers,
          body: payload,
          redirect: 'error',
          signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
        });
        result = await response.json();
      } catch {
        throw new SendError('Не удалось получить подтверждение от Telegram. Проверьте чат перед повтором.');
      }
      if (!response.ok || result?.ok !== true) {
        throw new SendError(telegramFailure(response.ok ? result?.error_code : response.status));
      }
      return 'Telegram принял сообщение.';
    },
  };
}
