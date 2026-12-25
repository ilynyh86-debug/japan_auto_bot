const DAY_MS = 86_400_000;
const JST_MS = 9 * 3_600_000;
/** Барнаул: UTC+7 круглый год */
const LOCAL_MS = 7 * 3_600_000;
export const LOCAL_CITY = "Барнаул";

export const WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];

/** ISO-номер дня недели: 1 = пн … 7 = вс. */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

/** Ближайшие 7 дней, начиная с сегодняшнего по Японии, отобранные по дням недели. */
export function auctionDates(days: number[], now: Date): string[] {
  const today = now.getTime() + JST_MS;
  return Array.from({ length: 7 }, (_, i) => new Date(today + i * DAY_MS).toISOString().slice(0, 10)).filter(
    (d) => days.length === 0 || days.includes(weekdayOf(d)),
  );
}

export const formatDate = (date: string): string => `${WEEKDAYS[weekdayOf(date) - 1]} ${date.slice(8, 10)}.${date.slice(5, 7)}`;

const localIso = (at: Date) => new Date(at.getTime() + LOCAL_MS).toISOString();
export const localDate = (at: Date): string => localIso(at).slice(0, 10);
export const localTime = (at: Date): string => localIso(at).slice(11, 16);

/** Японские дата и время торгов в местном времени; день указан, только если он другой. */
export function toLocal(date: string, time: string): string {
  const at = new Date(`${date}T${time}:00+09:00`);
  const day = localDate(at);
  return `${day === date ? "" : `${formatDate(day)} `}${localTime(at)}`;
}
