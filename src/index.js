import { loadEnvFile } from 'node:process';
import { readConfig } from './config.js';
import { createApp } from './app.js';

try {
  try {
    loadEnvFile('.env');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const config = readConfig();
  const app = await createApp(config);
  const server = app.listen(config.port, '127.0.0.1', () => {
    console.log(`Уведомления фитнес-клуба: http://127.0.0.1:${config.port} (${config.mode})`);
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.on('error', (error) => {
    console.error(`Сервер не запущен (${error.code || 'ошибка запуска'}).`);
    process.exitCode = 1;
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
