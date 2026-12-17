export const MAX_FILE_SIZE = 10 * 1024 * 1024;
const EMAIL = /^[A-Za-z0-9_+!#$%&'*/=?^`{|}~-]+(?:\.[A-Za-z0-9_+!#$%&'*/=?^`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const TELEGRAM = /^(?:-?[1-9]\d{0,15}|@[A-Za-z][A-Za-z0-9_]{3,31})$/;

export class InputError extends Error {}

function value(fields, name) {
  const field = fields[name];
  if (field === undefined) return '';
  if (typeof field !== 'string') throw new InputError('Каждое поле можно передать только один раз.');
  return field.trim();
}

export function readNotification(fields, file) {
  const channel = value(fields, 'channel');
  const recipient = value(fields, 'recipient');
  const subject = value(fields, 'subject');
  const message = value(fields, 'message');
  if (channel !== 'email' && channel !== 'telegram') throw new InputError('Выберите канал отправки.');
  if (channel === 'email' && (recipient.length > 254 || !EMAIL.test(recipient))) {
    throw new InputError('Введите один адрес электронной почты, например member@example.com.');
  }
  if (channel === 'telegram' && !TELEGRAM.test(recipient)) {
    throw new InputError('Введите числовой Chat ID или @имя доступного боту канала.');
  }
  if (channel === 'email' && (!subject || subject.length > 200 || /[\r\n\x00]/.test(subject))) {
    throw new InputError('Для email укажите тему в одну строку, до 200 символов.');
  }
  const limit = channel === 'telegram' && file ? 1024 : 4096;
  if (!message || message.length > limit || message.includes('\0')) {
    throw new InputError(`Введите текст сообщения длиной от 1 до ${limit} символов.`);
  }
  let attachment = null;
  if (file) {
    if (!file.size) throw new InputError('Прикреплённый файл пуст.');
    const filename = file.originalname.normalize('NFC').replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 180);
    const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(file.mimetype) ? file.mimetype : 'application/octet-stream';
    attachment = { filename: filename || 'attachment', mimeType, buffer: file.buffer };
  }
  return { channel, recipient, subject: channel === 'email' ? subject : '', message, attachment };
}
