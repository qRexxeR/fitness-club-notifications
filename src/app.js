import express from 'express';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { createJournal } from './journal.js';
import { readNotification, InputError, MAX_FILE_SIZE } from './notification.js';
import { createSenders, SendError } from './senders.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: MAX_FILE_SIZE + 1, files: 1, fields: 4, fieldSize: 24 * 1024, parts: 6 },
}).single('attachment');

export async function createApp(config, {
  journal = createJournal(config.logFile),
  senders = createSenders(config),
} = {}) {
  await journal.init();
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    const host = req.get('host') || '';
    const origin = req.get('origin');
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host)
      || (origin && origin !== `http://${host}`)) {
      return res.status(403).json({ error: 'Доступ разрешён из локального интерфейса приложения.' });
    }
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/status', (_req, res) => {
    res.json({ mode: config.mode, channels: config.channels });
  });
  app.get('/api/log', async (_req, res) => {
    res.json({ entries: await journal.recent() });
  });
  app.post('/api/send', (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      return res.status(415).json({ error: 'Отправьте данные из формы уведомления.' });
    }
    upload(req, res, next);
  }, async (req, res) => {
    if (req.file?.size > MAX_FILE_SIZE) return res.status(413).json({ error: 'Размер файла превышает 10 МБ.' });
    const notification = readNotification(req.body, req.file);
    const { channel, recipient } = notification;
    const entry = { timestamp: new Date().toISOString(), channel, recipient, status: 'failed', detail: '' };
    let responseStatus = 200;
    if (config.mode === 'demo') {
      entry.status = 'simulated';
      entry.detail = 'Пробный запуск. Уведомление не отправлено.';
    } else if (!config.channels[channel]) {
      responseStatus = 503;
      entry.detail = 'Подключение для выбранного канала не настроено.';
    } else {
      try {
        entry.detail = await senders[channel](notification) || 'Сервис принял уведомление.';
        entry.status = 'sent';
      } catch (error) {
        responseStatus = 502;
        entry.detail = error instanceof SendError ? error.message : 'Сервис отправки не подтвердил операцию.';
      }
    }
    try {
      await journal.append(entry);
    } catch {
      const warning = 'Операцию не удалось сохранить в журнале. Проверьте доступ к файлу журнала.';
      return res.status(responseStatus === 200 ? 200 : responseStatus)
        .json({ entry, warning, ...(responseStatus !== 200 ? { error: entry.detail } : {}) });
    }
    return res.status(responseStatus).json({ entry, ...(responseStatus !== 200 ? { error: entry.detail } : {}) });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Операция не найдена.' }));
  app.use(express.static(publicDir));
  app.use((error, _req, res, _next) => {
    if (error instanceof InputError) return res.status(400).json({ error: error.message });
    if (error instanceof multer.MulterError) {
      return error.code === 'LIMIT_FILE_SIZE'
        ? res.status(413).json({ error: 'Размер файла превышает 10 МБ.' })
        : res.status(400).json({ error: 'Проверьте поля и прикрепите не более одного файла.' });
    }
    if (/^(?:Multipart:|Unexpected end of form|Malformed part header)/.test(error.message || '')) {
      return res.status(400).json({ error: 'Запрос формы повреждён.' });
    }
    return res.status(500).json({ error: 'Внутренняя ошибка. Проверьте доступ к файлу журнала.' });
  });
  return app;
}
