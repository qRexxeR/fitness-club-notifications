"use strict";

const byId = (id) => document.getElementById(id);
const form = byId("notification-form");
const recipient = byId("recipient");
const subject = byId("subject");
const message = byId("message");
const attachment = byId("attachment");
const send = byId("send");
const result = byId("result");
const refresh = byId("refresh");

const maxFileSize = 10 * 1024 * 1024;
const channelNames = { email: "Электронная почта", telegram: "Telegram" };
const outcomes = {
  sent: "Отправлено",
  failed: "Ошибка",
  simulated: "Имитация"
};
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

let serverStatus = null;
let sending = false;
let activeChannel = "email";
const addresses = { email: "", telegram: "" };

function showResult(text, tone = "success") {
  result.dataset.tone = tone;
  result.textContent = text;
  result.hidden = !text;
}

function updateSend() {
  send.disabled = sending || !serverStatus || !serverStatus.channels[activeChannel];
  const status = byId("channel-status");
  status.textContent = !serverStatus
    ? "Отправка станет доступна после подключения к серверу."
    : !serverStatus.channels[activeChannel]
      ? "Подключение для выбранного канала не настроено."
      : "";
  status.hidden = !status.textContent;
}

function updateMessageLimit() {
  const caption = activeChannel === "telegram" && attachment.files.length > 0;
  const limit = caption ? 1024 : 4096;
  message.maxLength = limit;
  message.setCustomValidity(message.value.length > limit ? `Сократите сообщение до ${limit} символов.` : "");
  const count = byId("message-count");
  count.dataset.over = String(message.value.length > limit);
  count.textContent = `${message.value.length} / ${limit}`;
  const help = byId("message-help");
  help.hidden = !caption;
  help.textContent = caption ? "В Telegram текст передаётся как подпись к файлу." : "";
}

function updateFile() {
  const file = attachment.files[0];
  const tooLarge = !!file && file.size > maxFileSize;
  attachment.setCustomValidity(tooLarge ? "Файл должен быть не больше 10 МиБ." : "");
  const fileInfo = byId("attachment-info");
  fileInfo.dataset.error = String(tooLarge);
  fileInfo.textContent = file
    ? `${file.name} (${new Intl.NumberFormat("ru-RU").format(file.size)} байт)${tooLarge ? " · превышен лимит" : ""}`
    : "До 10 МиБ";
  byId("clear-attachment").hidden = !file;
  updateMessageLimit();
}

function updateChannel() {
  addresses[activeChannel] = recipient.value;
  activeChannel = form.elements.channel.value;
  const isEmail = activeChannel === "email";
  recipient.type = isEmail ? "email" : "text";
  recipient.inputMode = isEmail ? "email" : "text";
  recipient.value = addresses[activeChannel];
  recipient.placeholder = isEmail ? "name@example.com" : "-1001234567890 или @имя_канала";
  recipient.setCustomValidity("");
  byId("recipient-label").textContent = isEmail ? "Адрес получателя" : "Получатель в Telegram";
  const help = byId("recipient-help");
  help.hidden = isEmail;
  help.textContent = isEmail ? "" : "Укажите числовой chat ID или имя публичного канала.";
  byId("subject-field").hidden = !isEmail;
  subject.disabled = !isEmail;
  subject.required = isEmail;
  subject.setCustomValidity("");
  updateMessageLimit();
  updateSend();
}

async function getJson(url, options) {
  const response = await fetch(url, { cache: "no-store", ...options });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Сервер вернул ответ в неожиданном формате.");
  }
  return { response, data };
}

async function loadStatus() {
  const mode = byId("mode");
  try {
    const { response, data } = await getJson("/api/status");
    if (!response.ok || !data.channels || !["demo", "live"].includes(data.mode)) {
      throw new Error("Недоступен статус сервера.");
    }
    serverStatus = data;
    mode.dataset.tone = data.mode;
    mode.textContent = data.mode === "demo" ? "Демонстрационный режим" : "Реальная отправка";
  } catch {
    serverStatus = null;
    mode.dataset.tone = "error";
    mode.textContent = "Сервер недоступен";
  } finally {
    updateSend();
  }
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  return node;
}

function historyRow(entry) {
  const item = document.createElement("li");
  item.className = "history-item";
  const channel = element("span", "entry-channel", channelNames[entry.channel] || "Канал связи");
  const date = new Date(entry.timestamp);
  const time = element("time", "entry-time", Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date));
  if (!Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
  const address = element("span", "entry-recipient", entry.recipient);
  const status = element("span", "entry-result", outcomes[entry.status] || "Неизвестный результат");
  status.dataset.status = entry.status;
  item.append(channel, time, address, status);
  if (entry.status === "failed" && entry.detail) {
    item.append(element("p", "entry-detail", entry.detail));
  }
  return item;
}

async function loadHistory() {
  const note = byId("history-note");
  const list = byId("history-list");
  refresh.disabled = true;
  try {
    const { response, data } = await getJson("/api/log");
    if (!response.ok || !Array.isArray(data.entries)) throw new Error("Недоступен журнал.");
    const entries = data.entries;
    list.replaceChildren(...entries.map(historyRow));
    list.hidden = !entries.length;
    byId("empty").hidden = !!entries.length;
    note.textContent = "";
    note.hidden = true;
  } catch {
    note.textContent = "Не удалось загрузить журнал. Обновите его ещё раз.";
    note.hidden = false;
    byId("empty").hidden = true;
  } finally {
    refresh.disabled = false;
  }
}

function validateForm() {
  recipient.value = recipient.value.trim();
  const invalidTelegram = activeChannel === "telegram"
    && !/^(?:-?[1-9]\d{0,15}|@[A-Za-z][A-Za-z0-9_]{3,31})$/.test(recipient.value);
  recipient.setCustomValidity(invalidTelegram ? "Укажите числовой chat ID или имя публичного канала с @." : "");
  subject.setCustomValidity(activeChannel === "email" && !subject.value.trim() ? "Укажите тему письма." : "");
  updateFile();
  if (!message.value.trim() && message.value.length <= message.maxLength) {
    message.setCustomValidity("Введите текст сообщения.");
  }
  return form.reportValidity();
}

function setSending(value) {
  sending = value;
  send.textContent = value ? "Отправляем…" : "Отправить";
  form.setAttribute("aria-busy", String(value));
  for (const control of form.querySelectorAll("input, textarea")) {
    control.disabled = value || (control === subject && activeChannel !== "email");
  }
  byId("clear-attachment").disabled = value;
  updateSend();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending || !serverStatus?.channels[activeChannel] || !validateForm()) return;
  const fields = new FormData(form);
  if (!attachment.files.length) fields.delete("attachment");
  showResult("");
  setSending(true);
  try {
    const { response, data } = await getJson("/api/send", { method: "POST", body: fields });
    const entry = data.entry;
    const warning = data.warning ? ` ${data.warning}` : "";
    if (!response.ok || !entry || entry.status === "failed") {
      showResult((data.error || entry?.detail || "Не удалось отправить уведомление.") + warning, "error");
    } else if (entry.status === "simulated") {
      const notice = warning ? "Выполнена имитация отправки." : "Тестовая отправка записана в журнал. Сообщение не доставлялось.";
      showResult(notice + warning, warning ? "warning" : "success");
    } else if (entry.status === "sent") {
      showResult(`Сервис принял уведомление для получателя ${entry.recipient}.${warning}`, warning ? "warning" : "success");
    } else {
      showResult("Результат операции неизвестен. Проверьте журнал.", "error");
    }
  } catch {
    showResult("Не удалось получить ответ сервера. Проверьте журнал перед повторной отправкой.", "error");
  } finally {
    setSending(false);
    loadHistory();
  }
});

for (const input of document.querySelectorAll("input[name='channel']")) {
  input.addEventListener("change", updateChannel);
}
recipient.addEventListener("input", () => recipient.setCustomValidity(""));
subject.addEventListener("input", () => subject.setCustomValidity(""));
message.addEventListener("input", updateMessageLimit);
attachment.addEventListener("change", updateFile);
byId("clear-attachment").addEventListener("click", () => {
  attachment.value = "";
  updateFile();
  attachment.focus();
});
refresh.addEventListener("click", () => {
  loadStatus();
  loadHistory();
});

updateChannel();
updateFile();
loadStatus();
loadHistory();
