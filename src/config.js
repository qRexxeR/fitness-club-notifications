import { resolve } from 'node:path';

function readPort(value, fallback, name) {
  const port = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Проверьте значение ${name} (порт от 1 до 65535).`);
  }
  return port;
}

function readFlag(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`Проверьте значение ${name} (true или false).`);
}

export function readConfig(env = process.env) {
  const mode = env.APP_MODE || 'demo';
  if (mode !== 'demo' && mode !== 'live') throw new Error('APP_MODE: укажите demo или live.');
  const smtp = {
    host: env.SMTP_HOST?.trim() || '',
    port: readPort(env.SMTP_PORT, 587, 'SMTP_PORT'),
    secure: readFlag(env.SMTP_SECURE, false, 'SMTP_SECURE'),
    requireTLS: readFlag(env.SMTP_REQUIRE_TLS, true, 'SMTP_REQUIRE_TLS'),
    user: env.SMTP_USER || '',
    password: env.SMTP_PASSWORD || '',
    from: env.SMTP_FROM?.trim() || '',
  };
  const telegram = { token: env.TELEGRAM_BOT_TOKEN?.trim() || '' };
  const channels = {
    email: mode === 'demo' || Boolean(smtp.host && smtp.from && Boolean(smtp.user) === Boolean(smtp.password)),
    telegram: mode === 'demo' || /^\d+:[A-Za-z0-9_-]+$/.test(telegram.token),
  };
  return { mode, channels, smtp, telegram, port: readPort(env.PORT, 3000, 'PORT'),
    logFile: resolve(env.LOG_FILE || 'data/notifications.jsonl') };
}
