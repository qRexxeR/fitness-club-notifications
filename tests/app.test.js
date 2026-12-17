import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { MAX_FILE_SIZE } from '../src/notification.js';
import { SendError } from '../src/senders.js';

async function fixture(t, env = {}, dependencies) {
  const directory = await mkdtemp(join(tmpdir(), 'fitness-notify-'));
  const config = readConfig({ LOG_FILE: join(directory, 'notifications.jsonl'), ...env });
  const app = await createApp(config, dependencies);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
    await rm(directory, { recursive: true, force: true });
  });
  return { origin: `http://127.0.0.1:${server.address().port}`, config };
}

function form(fields, attachment) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  if (attachment) body.append('attachment', new Blob([attachment]), 'График.txt');
  return body;
}

const email = {
  channel: 'email', recipient: 'member@example.com', subject: 'Изменение расписания',
  message: 'Тренировка перенесена на 19:00.',
};

test('деморежим обслуживает форму и сохраняет оба канала в JSONL без текста и файла', async t => {
  const senders = {
    email: () => assert.fail('demo called email sender'),
    telegram: () => assert.fail('demo called Telegram sender'),
  };
  const { origin, config } = await fixture(t, {}, { senders });
  assert.equal((await fetch(origin)).status, 200);
  assert.deepEqual(await (await fetch(origin + '/api/status')).json(), {
    mode: 'demo', channels: { email: true, telegram: true },
  });
  for (const fields of [email, { channel: 'telegram', recipient: '-1001234567890', message: email.message }]) {
    const response = await fetch(origin + '/api/send', { method: 'POST', body: form(fields, 'график') });
    assert.equal(response.status, 200);
    const { entry } = await response.json();
    assert.equal(entry.status, 'simulated');
    assert.equal(entry.recipient, fields.recipient);
    assert.ok(Number.isFinite(Date.parse(entry.timestamp)));
  }
  const { entries } = await (await fetch(origin + '/api/log')).json();
  assert.deepEqual(entries.map(row => row.channel), ['telegram', 'email']);
  const records = (await readFile(config.logFile, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(records.length, 2);
  assert.ok(records.every(row => !('message' in row) && !('attachment' in row)));
});

test('live передаёт вложение адаптеру и журналирует принятие и ошибку провайдера', async t => {
  const senders = {
    email: async notification => {
      assert.equal(notification.attachment.filename, 'График.txt');
      assert.equal(notification.attachment.buffer.toString(), 'график');
      return 'SMTP принял уведомление.';
    },
    telegram: async () => { throw new SendError('Telegram отклонил сообщение.'); },
  };
  const { origin } = await fixture(t, {
    APP_MODE: 'live', SMTP_HOST: 'localhost', SMTP_FROM: 'club@example.com', TELEGRAM_BOT_TOKEN: '42:test',
  }, { senders });
  const sent = await fetch(origin + '/api/send', { method: 'POST', body: form(email, 'график') });
  assert.equal(sent.status, 200);
  assert.equal((await sent.json()).entry.status, 'sent');
  const failed = await fetch(origin + '/api/send', {
    method: 'POST', body: form({ channel: 'telegram', recipient: '42', message: 'Тест' }),
  });
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).entry.detail, 'Telegram отклонил сообщение.');
  const { entries } = await (await fetch(origin + '/api/log')).json();
  assert.deepEqual(entries.map(row => row.status), ['failed', 'sent']);
});

test('сервер отклоняет неверные поля, просроченный лимит вложения и запрос другого сайта', async t => {
  const { origin } = await fixture(t);
  const expectations = [
    [400, form({ ...email, subject: '' })],
    [400, form({ ...email, recipient: 'one@example.com,two@example.com' })],
    [400, form({ channel: 'telegram', recipient: '42', message: 'a'.repeat(1025) }, 'файл')],
    [413, form(email, Buffer.alloc(MAX_FILE_SIZE + 1))],
  ];
  for (const [status, body] of expectations) {
    const response = await fetch(origin + '/api/send', { method: 'POST', body });
    assert.equal(response.status, status);
    assert.ok((await response.json()).error);
  }
  const otherSite = await fetch(origin + '/api/send', {
    method: 'POST', headers: { origin: 'https://other.example' }, body: form(email),
  });
  assert.equal(otherSite.status, 403);
  assert.deepEqual(await (await fetch(origin + '/api/log')).json(), { entries: [] });
});

test('ненастроенный live-канал отражается в статусе и журнале', async t => {
  const { origin } = await fixture(t, { APP_MODE: 'live' });
  const status = await (await fetch(origin + '/api/status')).json();
  assert.deepEqual(status.channels, { email: false, telegram: false });
  const result = await fetch(origin + '/api/send', { method: 'POST', body: form(email) });
  assert.equal(result.status, 503);
  const { entry } = await result.json();
  assert.equal(entry.status, 'failed');
  assert.deepEqual((await (await fetch(origin + '/api/log')).json()).entries, [entry]);
});
