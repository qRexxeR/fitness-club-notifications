import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { createSenders } from '../src/senders.js';

const telegramConfig = { telegram: { token: '123:fake_secret' } };
const acceptedResult = () => Response.json({ ok: true, result: { message_id: 1 } });
const sampleAttachment = { filename: 'schedule.txt', mimeType: 'text/plain', buffer: Buffer.from('Club hours') };

test('Telegram sends text as JSON with sendMessage', async () => {
  const telegram = createSenders(telegramConfig, {
    telegramFetch: async (url, options) => {
      assert.equal(url, 'https://api.telegram.org/bot123:fake_secret/sendMessage');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['content-type'], 'application/json');
      assert.deepEqual(JSON.parse(options.body), { chat_id: '-100123', text: 'Привет!' });
      return acceptedResult();
    },
  }).telegram;

  assert.equal(await telegram({ recipient: '-100123', message: 'Привет!' }), 'Telegram принял сообщение.');
});

test('Telegram sends text and attachment together with sendDocument', async () => {
  const telegram = createSenders(telegramConfig, {
    telegramFetch: async (url, options) => {
      assert.match(url, /\/sendDocument$/);
      assert.equal(options.body.get('chat_id'), '@club_news');
      assert.equal(options.body.get('caption'), 'Новое расписание');
      const document = options.body.get('document');
      assert.equal(document.name, 'schedule.txt');
      assert.equal(document.type, 'text/plain');
      assert.equal(await document.text(), 'Club hours');
      return acceptedResult();
    },
  }).telegram;

  await telegram({ recipient: '@club_news', message: 'Новое расписание', attachment: sampleAttachment });
});

test('Telegram rejects a caption above the limit before making a request', async () => {
  const telegram = createSenders(telegramConfig, {
    telegramFetch: () => assert.fail('Unexpected Telegram request'),
  }).telegram;

  await assert.rejects(telegram({ recipient: '123', message: 'а'.repeat(1_025), attachment: sampleAttachment }), /1024/);
});

test('Telegram never exposes the token or the raw error from the provider', async () => {
  const telegram = createSenders(telegramConfig, {
    telegramFetch: async () => Response.json({ ok: false, description: 'bot123:fake_secret' }, { status: 403 }),
  }).telegram;

  await assert.rejects(telegram({ recipient: '123', message: 'Text' }), {
    message: 'Бот не может отправить сообщение в этот чат.',
  });
});

test('SMTP sends a MIME attachment through a local SMTP server', { timeout: 10_000 }, async (t) => {
  const connections = new Set();
  let received = '';
  const server = createServer((socket) => {
    connections.add(socket);
    socket.setEncoding('utf8');
    socket.once('close', () => connections.delete(socket));
    socket.write('220 local.test SMTP ready\r\n');
    let dataMode = false;
    let pending = '';
    socket.on('data', (chunk) => {
      pending += chunk;
      let end;
      while ((end = pending.indexOf('\r\n')) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (dataMode) {
          if (line === '.') {
            dataMode = false;
            socket.write('250 Message accepted\r\n');
          } else {
            received += `${line}\r\n`;
          }
        } else if (line === 'DATA') {
          dataMode = true;
          socket.write('354 End with a dot\r\n');
        } else if (line === 'QUIT') {
          socket.end('221 Bye\r\n');
        } else {
          socket.write('250 OK\r\n');
        }
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const socket of connections) socket.destroy();
    return new Promise((resolve) => server.close(resolve));
  });

  const email = createSenders({ smtp: { host: '127.0.0.1', port: server.address().port, from: 'club@example.test' } }).email;
  await email({ recipient: 'member@example.test', subject: 'Schedule', message: 'New hours', attachment: sampleAttachment });

  assert.match(received, /To: member@example\.test/);
  assert.match(received, /Subject: Schedule/);
  assert.match(received, /multipart\/mixed/);
  assert.match(received, /filename=schedule\.txt/);
  assert.match(received, /New hours/);
  assert.match(received, new RegExp(sampleAttachment.buffer.toString('base64')));
});

test('SMTP failures are reported without exposing provider credentials', async () => {
  const email = createSenders({ smtp: { host: 'smtp.example.test', from: 'club@example.test' } }, {
    smtpTransport: {
      async sendMail() { throw Object.assign(new Error('Password: NEVER_EXPOSE'), { code: 'EAUTH' }); },
    },
  }).email;
  await assert.rejects(email({ recipient: 'member@example.test', subject: 'Schedule', message: 'New hours' }), {
    message: 'Почтовый сервер отклонил авторизацию.',
  });
});
