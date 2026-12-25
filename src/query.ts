import { MAKES, MODELS } from "./dictionary";
import type { Query } from "./types";

export type ParseResult = { ok: true; query: Query } | { ok: false; error: string };

const DAY_NAMES: string[][] = [
  ["пн", "понедельник", "mon", "monday"],
  ["вт", "вторник", "tue", "tuesday"],
  ["ср", "среда", "среду", "wed", "wednesday"],
  ["чт", "четверг", "thu", "thursday"],
  ["пт", "пятница", "пятницу", "fri", "friday"],
  ["сб", "суббота", "субботу", "sat", "saturday"],
  ["вс", "воскресенье", "sun", "sunday"],
];
const DAYS = new Map(DAY_NAMES.flatMap((names, i) => names.map((n) => [n, i + 1] as const)));

const FWD4 = ["4wd", "4вд", "awd", "4x4", "4х4", "полный", "полным"];
const FWD2 = ["2wd", "2вд", "fwd", "rwd", "передний", "задний", "неполный"];
const AT = ["автомат", "акпп", "at", "ат", "cvt", "вариатор"];
const MT = ["механика", "мкпп", "mt", "мт", "ручка"];
const REFRESH = ["обнови", "обновить", "обнови!", "refresh"];
const NOISE = new Set(["привод", "приводом", "коробка", "кпп", "год", "года", "году", "годы", "г", "гг", "и", "в", "во", "на", "день", "дни", "марка", "модель", "номер"]);

// Кириллические буквы, неотличимые на вид от латинских: частая опечатка в номере кузова.
const LOOKALIKE: Record<string, string> = { А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", У: "Y", Х: "X" };

type Alias = { key: string; value: string };
const byLength = (a: Alias, b: Alias) => b.key.length - a.key.length;
const aliases = (dict: Record<string, string[]>): Alias[] =>
  Object.entries(dict).flatMap(([value, list]) => [...new Set([value.toLowerCase(), ...list])].map((key) => ({ key, value }))).sort(byLength);
const MAKE_ALIASES = aliases(MAKES);
const MODEL_ALIASES = aliases(MODELS);

function matchPrefix(text: string, list: Alias[]): { value: string; rest: string } | undefined {
  const hit = list.find((a) => text === a.key || text.startsWith(a.key + " "));
  return hit && { value: hit.value, rest: text.slice(hit.key.length).trim() };
}

function dayRange(from: number, to: number): number[] {
  const out = [from];
  for (let d = from; d !== to; ) out.push((d = (d % 7) + 1));
  return out;
}

export function parseQuery(input: string, currentYear: number): ParseResult {
  const days = new Set<number>();
  const query: Query = { make: "", model: "", days: [] };
  const isYear = (n: number) => n >= 1950 && n <= currentYear + 1;

  let text = input.toLowerCase().replace(/[–—−]/g, "-").replace(/((?:оценк[а-я]*|балл|grade)\s*:?\s*(?:от\s*)?\d),(\d)(?!\d)/, "$1.$2").replace(/[,;\n\t]+/g, " ").replace(/\s+/g, " ").trim();

  text = text.replace(/(?:^|\s)(?:номер\s+)?(?:кузова|кузов|chassis)\s*:?\s*(?:№\s*)?([a-zа-я0-9-]+)/, (_, c: string) => {
    query.chassis = c.toUpperCase().replace(/[А-Я]/g, (ch) => LOOKALIKE[ch] ?? ch);
    return " ";
  });
  if (query.chassis && /[^A-Z0-9-]/.test(query.chassis)) return { ok: false, error: "Номер кузова напишите латиницей, например: кузов ZSU65" };

  text = text.replace(/(?:^|\s)(?:не полный|полный нет|не 4wd)(?=\s|$)/g, " 2wd ").replace(/(?:^|\s)полный да(?=\s|$)/g, " 4wd ");

  // Раньше годов: иначе «пробег до 2000» станет годом
  text = text.replace(/(?:^|\s)(?:оценк[а-я]*|балл|grade)\s*:?\s*(?:от\s*)?(\d(?:\.\d)?)(?:\s*(?:и выше|\+))?(?=\s|$)/, (_, n: string) => {
    query.gradeFrom = +n;
    return " ";
  });
  text = text.replace(
    /(?:^|\s)пробег[а-я]*\s*:?\s*(?:до\s*)?(\d{1,3}(?:[ .]000)|\d+)(\s*(?:тыс[а-я]*\.?|т\.?|к|k)(?=\s|$|км))?(?:\s*км\.?)?(?=\s|$)/,
    (_, n: string, thousand?: string) => {
      const value = +n.replace(/\D/g, "");
      query.mileageTo = thousand || value < 1000 ? value * 1000 : value; // «до 80» — это 80 тысяч
      return " ";
    },
  );
  if (/(?:^|\s)(?:оценк|балл|grade)/.test(text)) return { ok: false, error: "Оценку напишите так: оценка от 4" };
  if (/(?:^|\s)пробег/.test(text)) return { ok: false, error: "Пробег напишите так: пробег до 80000" };

  const years: number[] = [];
  text = text.replace(/(?:^|\s)(\d{4})\s*-\s*(\d{4})(?=\s|$|г)/g, (m, a: string, b: string) => {
    if (!isYear(+a) || !isYear(+b)) return m;
    years.push(+a, +b);
    return " ";
  });
  text = text.replace(/(?:^|\s)(от|до|с|по)\s+(\d{4})(?=\s|$|г)/g, (m, word: string, y: string) => {
    if (!isYear(+y)) return m;
    if (word === "от" || word === "с") query.yearFrom = +y;
    else query.yearTo = +y;
    return " ";
  });
  text = text.replace(/(^|\s)([а-яa-z]+)\s*-\s*([а-яa-z]+)(?=\s|$)/g, (m, _s, a: string, b: string) => {
    const from = DAYS.get(a);
    const to = DAYS.get(b);
    if (!from || !to) return m;
    dayRange(from, to).forEach((d) => days.add(d));
    return " ";
  });
  text = text.replace(/(?:^|\s)(?:с|от)\s+([а-яa-z]+)\s+(?:по|до)\s+([а-яa-z]+)(?=\s|$)/g, (m, a: string, b: string) => {
    const from = DAYS.get(a);
    const to = DAYS.get(b);
    if (!from || !to) return m;
    dayRange(from, to).forEach((d) => days.add(d));
    return " ";
  });

  const rest: string[] = [];
  for (const token of text.split(" ").filter(Boolean)) {
    const day = DAYS.get(token);
    if (day) days.add(day);
    else if (FWD4.includes(token)) query.drive = "4wd";
    else if (FWD2.includes(token)) query.drive = "2wd";
    else if (AT.includes(token)) query.gearbox = "at";
    else if (MT.includes(token)) query.gearbox = "mt";
    else if (REFRESH.includes(token)) query.refresh = true;
    else if (/^\d{4}г?$/.test(token) && isYear(parseInt(token))) years.push(parseInt(token));
    else if (!NOISE.has(token)) rest.push(token);
  }

  if (years.length) {
    query.yearFrom ??= Math.min(...years);
    query.yearTo ??= Math.max(...years);
  }
  if (query.yearFrom && query.yearTo && query.yearFrom > query.yearTo) [query.yearFrom, query.yearTo] = [query.yearTo, query.yearFrom];

  const make = matchPrefix(rest.join(" "), MAKE_ALIASES);
  if (!make) return { ok: false, error: "Не распознал марку. Начните с неё, например: Тойота Харриер 2018-2021 пн ср" };
  query.make = make.value;
  if (!make.rest) return { ok: false, error: `Укажите модель ${make.value}.` };

  const model = matchPrefix(make.rest, MODEL_ALIASES);
  if (model && !model.rest) query.model = model.value;
  else if (/[а-яё]/.test(make.rest)) return { ok: false, error: `Не распознал: «${make.rest}». Напишите модель латиницей, как на аукционе.` };
  else query.model = make.rest.toUpperCase();

  query.days = [...days].sort((a, b) => a - b);
  return { ok: true, query };
}
