import { afterEach, describe, expect, it, vi } from "vitest";
import { encode1251, findModels, hiddenFields, parseCatalog, parseLoader } from "../src/dvline";
import { JsReader } from "../src/jsliteral";
import { DAILY_LIMIT, searchLots } from "../src/search";
import type { Query } from "../src/types";

const PAGE = `<script>var is_auth=1;</script><form id=poisk class=poisk method=post>
<input type=hidden name=url_colour value='Цвета'><input type=hidden name=url_bid value='№ лота'>
<input type=hidden name=url_privod_add value='прив.'><input type=hidden name=url_kpp value='кпп'><input type=hidden name=page></form>
<textarea id=manuf_str style='display:none'>1:TOYOTA;3:MAZDA</textarea>
<textarea id=model_str style='display:none'>1:HARRIER (120);3:ATENZA SEDAN (2);3:ATENZA WAGON (3);3:CX-5 (9);</textarea>
<textarea id=model_str name=model_str style='display:none'></textarea>`;
const LOGIN = "<form id=form_auth></form>";

const row = (o: object) => ({ a: "none", b: "9746", c: "aj-abc", e: "USS Fukuoka", f: "23.12.2026", g: "[11:21]", h: "2021", k: "AXUH80", l: "FA", m: "Z", o: "ff", t: "26000", u: "4.5", ...o });
const js = (s: string) => `'${s.replace(/[\\']/g, "\\$&").replace(/\n/g, "\\n").replace(/<\/script>/g, "</'+'script>")}'`;
const loader = (rows: object[], total = rows.length) =>
  `<script><!--\nparent.ajx.dataReady(\n '1',\n ${js("debug <b>it's</b></script>")},\n {'tpl_poisk': ${js(`var data={"body":${JSON.stringify(rows)},"navi":{"rows":"${total}"}};`)}}\n)\n//--></script>`;
const NOW = new Date("2026-12-22T18:00:00Z"); // 23.12 03:00 по Японии, среда
const query = (q: Partial<Query> = {}): Query => ({ make: "TOYOTA", model: "HARRIER", days: [3], ...q });

afterEach(() => vi.unstubAllGlobals());

function fakeSite(onLoad: (body: string) => string) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { pathname, search } = new URL(url);
    const authed = String((init.headers as Record<string, string>).cookie).includes("sid=ok");
    const reply = (s: string, headers = {}) => new Response(encode1251(s) as BodyInit, { headers });
    if (search.includes("file=loader")) {
      calls.push("load");
      return reply(onLoad(new TextDecoder("windows-1251").decode(init.body as Uint8Array<ArrayBuffer>)));
    }
    if (init.method === "POST") {
      calls.push("login");
      return String(init.body).includes("password=good") ? reply("", { "set-cookie": "sid=ok; path=/" }) : reply(LOGIN);
    }
    calls.push(pathname);
    return reply(authed ? PAGE : LOGIN);
  });
  const kv = new Map<string, string>();
  return { calls, store: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => void kv.set(k, v) } };
}
const creds = { login: "u", password: "good" };

describe("JsReader", () => {
  it("склейка строк, экранирование, ключи без кавычек", () =>
    expect(new JsReader(`{a:'x\\'y'+"z", 'b':[1,-2.5,null,true,], c:new Array("\\u0416",'\\\\')}`).value()).toEqual({ a: "x'yz", b: [1, -2.5, null, true], c: ["Ж", "\\"] }));
  it("обрезанный ответ даёт ошибку, а не зависание", () => expect(() => new JsReader("{a:'x").value()).toThrow());
});

it("каталог и скрытые поля", () => {
  const c = parseCatalog(PAGE);
  expect(c.makes[1]).toEqual({ id: "3", name: "MAZDA" });
  expect(findModels(c, "3", "CX5").found[0]?.raw).toBe("3:CX-5 (9)");
  expect(findModels(c, "3", "ATENZA").found).toHaveLength(2);
  expect(hiddenFields(PAGE)).toContainEqual(["url_bid", "№ лота"]);
});

it("ответ без данных означает истёкшую сессию", () => expect(parseLoader("ajx.dataReady('1','<html>',null)")).toBeNull());

describe("searchLots", () => {
  it("входит, запоминает сессию и передаёт фильтры", async () => {
    let sent = "";
    const { calls, store } = fakeSite((b) => ((sent = b), loader([row({})])));
    const q = query({ yearFrom: 2018, yearTo: 2021, gearbox: "at", days: [3, 7] });
    const { lots } = await searchLots(q, creds, store, NOW);
    expect(lots[0]).toMatchObject({ make: "TOYOTA", model: "HARRIER", year: 2021, mileageKm: 26000, grade: "4.5", date: "2026-12-23", time: "11:21", url: "https://auc.dvline.ru/aj-abc.htm" });
    const field = (n: string) => [...sent.matchAll(new RegExp(`name="${n.replace(/[[\]]/g, "\\$&")}"\\r\\n\\r\\n(.*)\\r\\n`, "g"))].map((m) => m[1]);
    expect(field("day[]")).toEqual(["4", "1"]);
    expect([field("set_model_options"), field("year"), field("year2"), field("kpp"), field("privod_add"), field("page")].flat()).toEqual(["1:HARRIER (120)", "2018", "2021", "2", "прив.", "1"]);
    await searchLots({ ...q, refresh: true }, creds, store, NOW);
    expect(calls.filter((c) => c === "load")).toHaveLength(2);
    expect(calls.filter((c) => c === "login")).toHaveLength(1);
  });

  it("фильтрует привод, кузов, прошедшие и чужие дни", async () => {
    const rows = [
      row({ c: "aj-1", o: "4wd" }),
      row({ c: "aj-2", o: "awd" }),
      row({ c: "aj-3", o: "", m: "Z 4WD" }),
      row({ c: "aj-4", o: "ff" }),
      row({ c: "aj-5", o: "4wd", k: "ZSU65W" }),
      row({ c: "aj-6", o: "4wd", g: "[02:00]" }),
      row({ c: "aj-7", o: "4wd", f: "24.12.2026" }),
    ];
    const { store } = fakeSite(() => loader(rows));
    const ids = async (q: Partial<Query>) => (await searchLots(query(q), creds, store, NOW)).lots.map((l) => l.url.slice(-5, -4)).sort();
    expect(await ids({ drive: "4wd" })).toEqual(["1", "2", "3", "5"]);
    expect(await ids({ drive: "2wd" })).toEqual(["4"]);
    expect(await ids({ chassis: "ZSU65" })).toEqual(["5"]);
  });

  it("собирает все страницы и честно сообщает о пределе", async () => {
    const page = (b: string) => Number(/name="page"\r\n\r\n(\d+)/.exec(b)![1]);
    const site = (total: number) => fakeSite((b) => loader(Array.from({ length: 50 }, (_, i) => row({ c: `aj-${page(b)}x${i}` })), total)).store;
    expect((await searchLots(query(), creds, site(150), NOW)).lots).toHaveLength(150);
    expect(await searchLots(query(), creds, site(900), NOW)).toMatchObject({ total: 900, scanned: 500 });
  });

  it("неверный пароль", async () => {
    const { store } = fakeSite(() => "");
    await expect(searchLots(query(), { login: "u", password: "bad" }, store, NOW)).rejects.toThrow("Не удалось войти");
  });

  it("оценка и пробег", async () => {
    const rows = [
      row({ c: "aj-1", u: "4", t: "80000" }),
      row({ c: "aj-2", u: "3.5" }),
      row({ c: "aj-3", u: "R" }),
      row({ c: "aj-4", u: "" }),
      row({ c: "aj-5", u: "S", t: "" }),
      row({ c: "aj-6", u: "5", t: "80001" }),
    ];
    const { calls, store } = fakeSite(() => loader(rows));
    const ids = async (q: Partial<Query>) => (await searchLots(query(q), creds, store, NOW)).lots.map((l) => l.url.slice(-5, -4)).sort();
    expect(await ids({ gradeFrom: 4 })).toEqual(["1", "5", "6"]);
    expect(await ids({ gradeFrom: 4, mileageTo: 80000 })).toEqual(["1", "5"]);
    expect(calls.filter((c) => c === "load")).toHaveLength(1); // новый фильтр не требует нового поиска
  });

  it("память живёт 30 минут и не показывает прошедшие торги", async () => {
    const { calls, store } = fakeSite(() => loader([row({ g: "[03:20]" })]));
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
    const loads = () => calls.filter((c) => c === "load").length;
    expect(await searchLots(query(), creds, store, NOW)).toMatchObject({ lots: [{}], cachedAt: undefined });
    expect(await searchLots(query(), creds, store, at(10))).toMatchObject({ lots: [{}], cachedAt: NOW });
    expect((await searchLots(query(), creds, store, at(25))).lots).toEqual([]);
    expect(loads()).toBe(1);
    await searchLots(query(), creds, store, at(30));
    expect(loads()).toBe(2);
    await searchLots(query({ days: [4] }), creds, store, at(31));
    expect(loads()).toBe(3);
  });

  it("дневной лимит считает только обращения к сайту и сбрасывается в полночь по Барнаулу", async () => {
    const { calls, store } = fakeSite(() => loader([row({})]));
    const start = new Date("2026-12-23T16:30:00Z"); // 23:30 в Барнауле
    for (let i = 0; i < DAILY_LIMIT; i++) await searchLots(query({ refresh: true }), creds, store, start);
    await expect(searchLots(query({ refresh: true }), creds, store, start)).rejects.toThrow("Лимит на сегодня");
    expect((await searchLots(query(), creds, store, start)).cachedAt).toEqual(start);
    expect(calls.filter((c) => c === "load")).toHaveLength(DAILY_LIMIT);
    await searchLots(query({ refresh: true }), creds, store, new Date("2026-12-23T17:00:00Z"));
  });

  it("сбой записи в хранилище не мешает ответу", async () => {
    const { store } = fakeSite(() => loader([row({})]));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...store, put: async (k: string, v: string) => (k === "session" ? store.put(k, v) : Promise.reject(new Error("429"))) };
    expect((await searchLots(query(), creds, broken, NOW)).lots).toHaveLength(1);
  });
});
