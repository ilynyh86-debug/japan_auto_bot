import { LOCAL_CITY, localTime } from "./dates";
import { SiteError } from "./dvline";
import { buildMessages, describeQuery, esc } from "./format";
import { parseQuery } from "./query";
import { searchLots } from "./search";
import { sendFile, sendMessage, setWebhook, type Update } from "./telegram";

export interface Env {
  SESSIONS: KVNamespace;
  TELEGRAM_BOT_TOKEN: string;
  /** Случайная строка: латиница, цифры, «_» и «-» */
  WEBHOOK_SECRET: string;
  DVLINE_LOGIN: string;
  DVLINE_PASSWORD: string;
  /** Telegram ID через запятую, кому бот отвечает */
  ALLOWED_USERS?: string;
}

const MAX_LOTS = 100;

const HELP = `Напишите одним сообщением марку, модель и условия:

<b>Тойота Харриер 2018-2021 полный привод автомат пн ср</b>
<b>Honda Vezel от 2019 2wd кузов RV5 пт-вс</b>
<b>Тойота Харриер полный чт оценка от 4 пробег до 80000</b>

Обязательны только марка и модель. Если дни не указаны, ищу на 7 дней вперёд. Редкие модели пишите латиницей.

Ответ хранится 30 минут. Чтобы получить свежий, добавьте слово <b>обнови</b>.`;

async function handle(update: Update, env: Env): Promise<void> {
  const message = update.message;
  const text = message?.text?.trim();
  if (!message || !text) return;
  const chatId = message.chat.id;
  const reply = (html: string) => sendMessage(env.TELEGRAM_BOT_TOKEN, chatId, html);

  const userId = String(message.from?.id ?? "");
  if (!(env.ALLOWED_USERS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(userId)) {
    return reply(`Доступ закрыт. Ваш Telegram ID: <code>${userId}</code>. Добавьте его в ALLOWED_USERS.`);
  }
  if (text.startsWith("/")) return reply(HELP);

  const parsed = parseQuery(text, new Date().getUTCFullYear());
  if (!parsed.ok) return reply(esc(parsed.error));
  const q = parsed.query;

  try {
    const result = await searchLots(q, { login: env.DVLINE_LOGIN, password: env.DVLINE_PASSWORD }, env.SESSIONS, new Date(), () =>
      reply(esc(`Ищу: ${describeQuery(q)}…`)),
    );
    const age = result.cachedAt ? ` Данные на ${localTime(result.cachedAt)} (${LOCAL_CITY}), для свежих добавьте слово «обнови».` : "";
    if (!result.lots.length) {
      const partial = result.total > result.scanned ? ` Проверено ${result.scanned} из ${result.total}, сузьте запрос по годам или дням.` : "";
      const similar = result.similar.length ? ` Похожие названия на аукционе: ${result.similar.join(", ")}.` : "";
      return await reply(esc(`Подходящих лотов нет.${partial}${similar}${age}`));
    }
    const shown = result.lots.slice(0, MAX_LOTS);
    let header = `${describeQuery(q)}. Найдено: ${result.lots.length}`;
    if (shown.length < result.lots.length) header += `, показаны первые ${shown.length}`;
    if (result.total > result.scanned) header += `. Проверено ${result.scanned} лотов из ${result.total}, сузьте запрос по годам или дням`;
    if (age) header += `.${age}`;
    for (const part of buildMessages(header, shown)) await reply(part);
  } catch (e) {
    console.error(e);
    await reply(e instanceof SiteError ? esc(e.message) : "Внутренняя ошибка бота. Подробности в логах Cloudflare.");
    if (e instanceof SiteError && e.raw) await sendFile(env.TELEGRAM_BOT_TOKEN, chatId, "response.txt", e.raw, "Ответ сайта для разбора ошибки");
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!env.WEBHOOK_SECRET) return new Response("WEBHOOK_SECRET is not set", { status: 500 });

    if (request.method === "POST" && url.pathname === "/webhook") {
      if (request.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) return new Response("Forbidden", { status: 403 });
      ctx.waitUntil(handle(await request.json<Update>(), env).catch((e) => console.error(e)));
      return new Response("ok");
    }
    if (request.method === "GET" && url.pathname === "/setup" && url.searchParams.get("key") === env.WEBHOOK_SECRET) {
      return new Response(await setWebhook(env.TELEGRAM_BOT_TOKEN, `${url.origin}/webhook`, env.WEBHOOK_SECRET));
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
