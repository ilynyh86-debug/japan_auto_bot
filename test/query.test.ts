import { describe, expect, it } from "vitest";
import { auctionDates, toLocal } from "../src/dates";
import { buildMessages, describeQuery } from "../src/format";
import { parseQuery } from "../src/query";

const parse = (s: string) => {
  const r = parseQuery(s, 2026);
  if (!r.ok) throw new Error(r.error);
  return r.query;
};

describe("parseQuery", () => {
  it("полный запрос на русском", () =>
    expect(parse("Тойота Харриер 2018-2021 полный привод автомат кузов ZSU65 пн, ср")).toEqual({
      make: "TOYOTA", model: "HARRIER", yearFrom: 2018, yearTo: 2021, drive: "4wd", gearbox: "at", chassis: "ZSU65", days: [1, 3],
    }));
  it("английский и диапазон дней", () =>
    expect(parse("honda vezel 2019 2022 2wd cvt пт-пн")).toMatchObject({ make: "HONDA", model: "VEZEL", yearFrom: 2019, yearTo: 2022, drive: "2wd", gearbox: "at", days: [1, 5, 6, 7] }));
  it("от/до и с … по", () =>
    expect(parse("Мазда СХ-5 от 2017 до 2020 механика с вт по чт")).toMatchObject({ model: "CX-5", yearFrom: 2017, yearTo: 2020, gearbox: "mt", days: [2, 3, 4] }));
  it("неполный привод", () => expect(parse("Субару Форестер не полный").drive).toBe("2wd"));
  it("длинное имя важнее короткого", () => {
    expect(parse("тойота ленд крузер прадо").model).toBe("LAND CRUISER PRADO");
    expect(parse("тойота королла филдер").model).toBe("COROLLA FIELDER");
    expect(parse("мазда сх-30").model).toBe("CX-30");
  });
  it("кириллица в номере кузова", () => expect(parse("ниссан х-трейл кузов НТ32").chassis).toBe("HT32"));
  it("модель вне словаря латиницей", () => expect(parse("bmw x5 2019").model).toBe("X5"));
  it("числовая модель не принимается за год", () => expect(parse("peugeot 3008 2019")).toMatchObject({ model: "3008", yearFrom: 2019 }));
  it.each(["привет", "тойота", "тойота абракадабра"])("ошибка: %s", (s) => expect(parseQuery(s, 2026).ok).toBe(false));
});

describe("оценка, пробег, обновление", () => {
  it("полный пример", () => {
    const q = parse("Тойота Харриер 2018-2021 полный автомат чт оценка от 4 пробег до 80000 обнови");
    expect(q).toEqual({ make: "TOYOTA", model: "HARRIER", yearFrom: 2018, yearTo: 2021, drive: "4wd", gearbox: "at", gradeFrom: 4, mileageTo: 80000, refresh: true, days: [4] });
    expect(describeQuery(q)).toContain("оценка от 4, пробег до 80 000 км");
  });
  it.each(["80000", "80 000", "80.000", "80,000 км", "80 тыс", "80тыс. км", "80т", "80к", "80"])("пробег до %s", (s) =>
    expect(parse(`тойота харриер пробег до ${s} 2018-2021 чт`)).toEqual({ make: "TOYOTA", model: "HARRIER", yearFrom: 2018, yearTo: 2021, mileageTo: 80000, days: [4] }));
  it.each(["оценка от 4,5", "оценка 4.5", "оценка от 4.5 и выше", "оценка 4.5+"])("%s", (s) => expect(parse(`тойота харриер ${s} 2019`)).toMatchObject({ model: "HARRIER", gradeFrom: 4.5, yearFrom: 2019 }));
  it("небольшой пробег не принимается за год", () => expect(parse("тойота харриер пробег до 2000")).toEqual({ make: "TOYOTA", model: "HARRIER", mileageTo: 2000, days: [] }));
  it.each(["оценка до 4", "пробег от 20000"])("подсказка: %s", (s) => expect(parseQuery(`тойота харриер ${s}`, 2026)).toMatchObject({ ok: false, error: expect.stringContaining("напишите так") }));
});

it("время по Барнаулу", () => {
  expect(toLocal("2026-12-24", "10:14")).toBe("08:14");
  expect(toLocal("2026-12-24", "01:30")).toBe("ср 23.12 23:30");
});

describe("auctionDates", () => {
  const now = new Date("2026-12-22T17:00:00Z"); // в Японии уже среда 23-е
  it("считает от японской даты", () => expect(auctionDates([3, 1], now)).toEqual(["2026-12-23", "2026-12-28"]));
  it("без дней берёт неделю", () => expect(auctionDates([], now)).toHaveLength(7));
});

it("buildMessages делит длинный ответ и экранирует HTML", () => {
  const lot = { make: "TOYOTA", model: "A<B", year: 2020, mileageKm: 45000, grade: "4.5", date: "2026-12-23", url: "https://example.com/?a=1&b=2" };
  const out = buildMessages("Найдено", Array(60).fill(lot));
  expect(out.length).toBeGreaterThan(1);
  expect(out.every((m) => m.length <= 4096)).toBe(true);
  expect(out.join("").match(/Открыть лот/g)).toHaveLength(60);
  expect(out[0]).toContain("A&lt;B");
  expect(out[0]).toContain("45 000 км");
});
