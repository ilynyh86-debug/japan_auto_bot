import { JsReader, type Js } from "./jsliteral";
import { auctionDates } from "./dates";
import type { Lot, Query } from "./types";

const BASE = "https://auc.dvline.ru";
const PAGE_SIZE = 50;
const MAX_PAGES = 10;
const PARALLEL = 3;
const TIMEOUT_MS = 12_000;
const SESSION_KEY = "session";
const USER_AGENT = "Mozilla/5.0 (compatible; japan-auto-bot)";

export interface Credentials {
  login: string;
  password: string;
}

export interface SessionStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export interface SiteResult {
  /** Лоты до фильтров, которых нет на сайте */
  lots: RawLot[];
  /** Сколько лотов сайт нашёл */
  total: number;
  scanned: number;
  similar: string[];
}

/** Ошибка, текст которой можно показать пользователю; raw — ответ сайта для разбора. */
export class SiteError extends Error {
  constructor(
    message: string,
    readonly raw?: string,
  ) {
    super(message);
  }
}

type Cookies = Record<string, string>;
type Fields = [name: string, value: string][];

// ---------- кодировка windows-1251 ----------

const decode = (buf: ArrayBuffer) => new TextDecoder("windows-1251").decode(buf);

export function encode1251(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => {
    const c = ch.charCodeAt(0);
    if (c < 0x80) return c;
    if (c >= 0x410 && c <= 0x44f) return c - 0x350;
    if (c === 0x401) return 0xa8;
    if (c === 0x451) return 0xb8;
    if (c === 0x2116) return 0xb9;
    if (c === 0xa0) return 0xa0;
    return 0x3f;
  });
}

const unescapeHtml = (s: string) =>
  s.replace(/&(#\d+|nbsp|amp|lt|gt|quot);/g, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(Number(e.slice(1))) : ({ nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"' } as Record<string, string>)[e]!,
  );
const plain = (v: Js | undefined): string =>
  v === null || v === undefined ? "" : unescapeHtml(String(v).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

// ---------- HTTP ----------

async function request(path: string, cookies: Cookies, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}`, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        ...(init.headers as Record<string, string>),
        "user-agent": USER_AGENT,
        referer: `${BASE}/aj`,
        cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; "),
      },
    });
  } catch (e) {
    throw new SiteError(`Сайт auc.dvline.ru не ответил (${e instanceof Error ? e.name : "ошибка сети"}). Попробуйте позже.`);
  }
  for (const line of res.headers.getSetCookie()) {
    const m = /^([^=;]+)=([^;]*)/.exec(line);
    if (!m) continue;
    if (m[2] === "deleted" || m[2] === "") delete cookies[m[1]!];
    else cookies[m[1]!] = m[2]!;
  }
  const text = decode(await res.arrayBuffer());
  if (res.status >= 400) throw new SiteError(`Сайт auc.dvline.ru ответил ошибкой ${res.status}. Попробуйте позже.`, text);
  return { status: res.status, text };
}

const isLoggedIn = (html: string) => /\bis_auth\s*=\s*1\b/.test(html);

async function openSearchPage(creds: Credentials, store: SessionStore): Promise<{ html: string; cookies: Cookies }> {
  const saved = await store.get(SESSION_KEY);
  if (saved) {
    const cookies = JSON.parse(saved) as Cookies;
    const page = await request("aj", cookies);
    if (isLoggedIn(page.text)) return { html: page.text, cookies };
  }

  const cookies: Cookies = {};
  await request("aj", cookies);
  await request("aj", cookies, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: creds.login, password: creds.password, is_login: "1", ref: "aj" }).toString(),
  });
  const page = await request("aj", cookies);
  if (!isLoggedIn(page.text)) throw new SiteError("Не удалось войти на auc.dvline.ru. Проверьте логин и пароль.", page.text);
  await store.put(SESSION_KEY, JSON.stringify(cookies));
  return { html: page.text, cookies };
}

// ---------- форма поиска ----------

export interface Catalog {
  makes: { id: string; name: string }[];
  models: { makeId: string; name: string; raw: string }[];
}

export function parseCatalog(html: string): Catalog {
  const block = (id: string) =>
    [...html.matchAll(new RegExp(`<textarea id=["']?${id}["']?[^>]*>([^<]*)`, "g"))].map((m) => m[1]!).sort((a, b) => b.length - a.length)[0] ?? "";
  const pairs = (text: string) =>
    text.split(";").flatMap((item) => {
      const i = item.indexOf(":");
      return i < 0 ? [] : [{ id: item.slice(0, i).trim(), name: unescapeHtml(item.slice(i + 1)).trim() }];
    });
  return {
    makes: pairs(block("manuf_str")),
    models: pairs(block("model_str")).map(({ id, name }) => ({ makeId: id, name: name.replace(/\s*\(\d*\)$/, ""), raw: `${id}:${name}` })),
  };
}

export function hiddenFields(html: string): Fields {
  const start = html.search(/<form id=["']?poisk["']?[\s>]/);
  const form = html.slice(start, html.indexOf("</form>", start));
  if (start < 0) return [];
  return [...form.matchAll(/<input\s[^>]*type=["']?hidden["']?[^>]*>/g)].flatMap(([tag]) => {
    const name = /\bname=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/.exec(tag);
    const value = /\bvalue=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/.exec(tag);
    return name ? [[name[1] ?? name[2] ?? name[3]!, unescapeHtml(value?.[1] ?? value?.[2] ?? value?.[3] ?? "")] as [string, string]] : [];
  });
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Точное имя (с точностью до пробелов и дефисов), иначе — варианты кузова вида «ATENZA SEDAN». */
export function findModels(catalog: Catalog, makeId: string, model: string) {
  const own = catalog.models.filter((m) => m.makeId === makeId);
  const wanted = norm(model);
  const exact = own.filter((m) => norm(m.name) === wanted);
  if (exact.length) return { found: exact, similar: [] };
  const variants = own.filter((m) => m.name.toUpperCase().startsWith(`${model.toUpperCase()} `));
  if (variants.length && variants.length <= 4) return { found: variants, similar: [] };
  return { found: [], similar: own.filter((m) => norm(m.name).includes(wanted) || wanted.includes(norm(m.name))).map((m) => m.name).slice(0, 8) };
}

export function searchFields(hidden: Fields, make: string, model: string, q: Query, page: number): Fields {
  const base = new Map(hidden);
  base.set("page", String(page));
  const none = "-1";
  return [
    ...base,
    ...q.days.map((d): [string, string] => ["day[]", String((d % 7) + 1)]), // на сайте 1 = воскресенье
    ["set_manuf_options", make],
    ["set_model_options", model],
    ["kuzov[]", "0"],
    ["auct_name[]", "0"],
    ["rate[]", "0"],
    ["year", q.yearFrom ? String(q.yearFrom) : none],
    ["year2", q.yearTo ? String(q.yearTo) : none],
    ["probeg", ""],
    ["probeg2", ""],
    ["eng_v", ""],
    ["eng_v2", ""],
    // «Пустые» значения этих полей — подписи на языке страницы
    ["colour", base.get("url_colour") ?? ""],
    ["bid", base.get("url_bid") ?? ""],
    ["privod_add", base.get("url_privod_add") ?? ""],
    ["kpp", q.gearbox === "at" ? "2" : q.gearbox === "mt" ? "1" : (base.get("url_kpp") ?? "")],
  ];
}

// ---------- ответ загрузчика ----------

type Row = { [key: string]: Js };

/** Если данные — обычный JSON, встроенный разбор экономит процессорное время. */
function readData(code: string, start: number): Js {
  try {
    return JSON.parse(code.slice(start, code.lastIndexOf("}") + 1)) as Js;
  } catch {
    return new JsReader(code, start).value();
  }
}

export function parseLoader(text: string): { rows: Row[]; total: number } | null {
  const at = text.indexOf("ajx.dataReady(");
  if (at < 0) throw new SiteError("Сайт вернул ответ в незнакомом формате.", text);
  try {
    const reader = new JsReader(text, at + "ajx.dataReady(".length);
    reader.value();
    reader.expect(",");
    reader.value();
    reader.expect(",");
    const payload = reader.value();
    if (payload === null) return null; // сессия истекла: вместо данных пришла страница входа
    const code = Object.entries(payload).find(([k]) => k.startsWith("tpl_"))?.[1];
    const assign = typeof code === "string" ? /(?:^|[\s;{(])data\s*=\s*/.exec(code) : null;
    if (typeof code !== "string" || !assign) throw new Error("нет блока data");
    const data = readData(code, assign.index + assign[0].length) as { body?: Js; navi?: { rows?: Js } };
    const rows = (Array.isArray(data.body) ? data.body : Object.values(data.body ?? {})) as Row[];
    return { rows, total: Number(plain(data.navi?.rows).replace(/\D/g, "")) || rows.length };
  } catch (e) {
    throw new SiteError(`Не удалось разобрать ответ сайта: ${e instanceof Error ? e.message : e}`, text);
  }
}

export interface RawLot extends Lot {
  time?: string;
  drive?: string;
  equipment: string;
}

export function toLot(row: Row, make: string, model: string): RawLot | null {
  const link = plain(row.c);
  const date = /(\d{2})\.(\d{2})\.(\d{4})/.exec(plain(row.f));
  if (!link || !date) return null;
  const digits = (v: Js | undefined) => Number(plain(v).replace(/\D/g, "")) || undefined;
  return {
    make,
    model,
    year: digits(row.h),
    mileageKm: digits(row.t),
    grade: plain(row.u) || undefined,
    chassis: plain(row.k) || undefined,
    auction: plain(row.e) || undefined,
    lotNumber: plain(row.b) || undefined,
    date: `${date[3]}-${date[2]}-${date[1]}`,
    time: /\d{1,2}:\d{2}/.exec(plain(row.g))?.[0].padStart(5, "0"),
    drive: plain(row.o).toLowerCase() || undefined,
    equipment: plain(row.m),
    url: `${BASE}/${link}.htm`,
  };
}

const is4wd = (lot: RawLot) => /4wd|awd|4x4/i.test(`${lot.drive ?? ""} ${lot.equipment}`);

/** S — почти новая машина, выше любой цифры; R, RA и пустая оценка с цифрами не сравниваются. */
const gradeValue = (grade = ""): number => (/^S\b/i.test(grade) ? 10 : parseFloat(grade.replace(",", ".")) || 0);

/** Привод и кузов сверяются здесь: сайт пишет полный привод и как «4wd», и как «awd». */
export function matches(lot: RawLot, q: Query, now: Date): boolean {
  if (!auctionDates(q.days, now).includes(lot.date)) return false;
  if (lot.time && new Date(`${lot.date}T${lot.time}:00+09:00`) < now) return false;
  if (q.yearFrom && (!lot.year || lot.year < q.yearFrom)) return false;
  if (q.yearTo && (!lot.year || lot.year > q.yearTo)) return false;
  if (q.drive && is4wd(lot) !== (q.drive === "4wd")) return false;
  if (q.chassis && !norm(lot.chassis ?? "").startsWith(norm(q.chassis))) return false;
  if (q.gradeFrom && gradeValue(lot.grade) < q.gradeFrom) return false;
  if (q.mileageTo && (lot.mileageKm ?? 0) > q.mileageTo) return false; // без пробега лот остаётся в списке
  return true;
}

// ---------- поиск ----------

async function loadPage(cookies: Cookies, fields: Fields, model: string) {
  const id = String(Date.now());
  const boundary = `----bot${crypto.randomUUID().replace(/-/g, "")}`;
  const body =
    fields.map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("") + `--${boundary}--\r\n`;
  const { text } = await request(`aj?file=loader&Q=${encodeURIComponent(model)}&ajx=${id}-form`, cookies, {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body: encode1251(body),
  });
  const result = parseLoader(text);
  if (!result) throw new SiteError("Сайт сбросил вход во время поиска. Повторите запрос.");
  return result;
}

export async function fetchLots(q: Query, creds: Credentials, store: SessionStore): Promise<SiteResult> {
  const { html, cookies } = await openSearchPage(creds, store);
  const catalog = parseCatalog(html);
  if (!catalog.makes.length || !catalog.models.length) throw new SiteError("На странице поиска не найден список моделей.", html);

  const empty = { lots: [], total: 0, scanned: 0 };
  const make = catalog.makes.find((m) => norm(m.name) === norm(q.make));
  if (!make) return { ...empty, similar: [] };
  const { found, similar } = findModels(catalog, make.id, q.model);
  if (!found.length) return { ...empty, similar };

  const hidden = hiddenFields(html);
  const load = async (model: (typeof found)[number], page: number) => {
    const fields = searchFields(hidden, `${make.id}:${make.name}`, model.raw, q, page);
    const { rows, total } = await loadPage(cookies, fields, model.name);
    return { model, rows, total };
  };

  const pages: Awaited<ReturnType<typeof load>>[] = [];
  for (const model of found) pages.push(await load(model, 1));
  const total = pages.reduce((sum, p) => sum + p.total, 0);
  const rest = pages.flatMap((p) => Array.from({ length: Math.ceil(p.total / PAGE_SIZE) - 1 }, (_, i) => ({ model: p.model, page: i + 2 })));
  const queue = rest.slice(0, MAX_PAGES - pages.length);
  for (let i = 0; i < queue.length; i += PARALLEL) {
    pages.push(...(await Promise.all(queue.slice(i, i + PARALLEL).map((t) => load(t.model, t.page)))));
  }

  const unique = new Map<string, RawLot>();
  for (const { model, rows } of pages) {
    for (const row of rows) {
      const lot = toLot(row, make.name, model.name);
      if (lot) unique.set(lot.url, lot);
    }
  }
  return { lots: [...unique.values()], total, scanned: pages.reduce((sum, p) => sum + p.rows.length, 0), similar: [] };
}
