# Japan Auto Bot

Telegram-бот ищет запланированные торги на auc.dvline.ru и присылает марку, модель, год, пробег, оценку и ссылку на лот. Работает на Cloudflare Workers, без ИИ.

## Запрос

Одно сообщение, обязательны только марка и модель:

```
Тойота Харриер 2018-2021 полный привод автомат пн ср
Honda Vezel от 2019 2wd кузов RV5 пт-вс
```

- Дни: `пн`–`вс`, списком или диапазоном. Без дней поиск идёт на 7 дней вперёд, считая от сегодняшнего дня в Японии.
- Привод: `полный` / `4wd` или `передний` / `задний` / `2wd` (последние три означают «не полный»).
- Коробка: `автомат` или `механика`.
- Кузов: слово `кузов` и начало номера латиницей.
- Русские названия моделей лежат в `src/dictionary.ts`, остальные модели пишутся латиницей.

За один запрос просматривается до 500 лотов, в ответ приходит до 100. Если лотов больше, бот об этом пишет.

## Развёртывание

Нужны Node.js 22+, аккаунт Cloudflare и токен бота от @BotFather.

```bash
npm install
```

```bash
npx wrangler login
```

```bash
npm run deploy
```

Команда создаст хранилище `SESSIONS` и покажет адрес вида `https://japan-auto-bot.<имя>.workers.dev`. Затем задайте секреты, каждая команда спросит значение:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
```

```bash
npx wrangler secret put WEBHOOK_SECRET
```

```bash
npx wrangler secret put DVLINE_LOGIN
```

```bash
npx wrangler secret put DVLINE_PASSWORD
```

```bash
npx wrangler secret put ALLOWED_USERS
```

- `WEBHOOK_SECRET` — придумайте сами: 30+ символов, только латиница, цифры, `_` и `-`.
- `ALLOWED_USERS` — Telegram ID через запятую. Если ID неизвестен, введите `0`: бот пришлёт его в ответ на первое сообщение.

Подключите Telegram, открыв в браузере `https://japan-auto-bot.<имя>.workers.dev/setup?key=<WEBHOOK_SECRET>`. Ответ должен содержать `"ok":true`.

## Если сайт изменился

Бот пришлёт в чат файл `response.txt` с ответом сайта. По нему правится разбор в `src/dvline.ts`.

## Разработка

```bash
npm test
```

```bash
npm run typecheck
```
