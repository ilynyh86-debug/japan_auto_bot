import { formatDate, LOCAL_CITY, toLocal } from "./dates";
import type { Lot, Query } from "./types";

const LIMIT = 4000;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, " ");

export function describeQuery(q: Query): string {
  const parts = [`${q.make} ${q.model}`];
  if (q.yearFrom && q.yearTo) parts.push(q.yearFrom === q.yearTo ? `${q.yearFrom}` : `${q.yearFrom}–${q.yearTo}`);
  else if (q.yearFrom) parts.push(`от ${q.yearFrom}`);
  else if (q.yearTo) parts.push(`до ${q.yearTo}`);
  if (q.drive) parts.push(q.drive === "4wd" ? "полный привод" : "2WD");
  if (q.gearbox) parts.push(q.gearbox === "at" ? "автомат" : "механика");
  if (q.chassis) parts.push(`кузов ${q.chassis}`);
  if (q.gradeFrom) parts.push(`оценка от ${q.gradeFrom}`);
  if (q.mileageTo) parts.push(`пробег до ${thousands(q.mileageTo)} км`);
  return parts.join(", ");
}

export function formatLot(lot: Lot): string {
  const facts = [
    lot.year ? `${lot.year} г.` : "год не указан",
    lot.mileageKm === undefined ? "пробег не указан" : `${thousands(lot.mileageKm)} км`,
    lot.grade ? `оценка ${esc(lot.grade)}` : "без оценки",
  ];
  const place = [formatDate(lot.date) + (lot.time ? ` ${lot.time} JST (${toLocal(lot.date, lot.time)} ${LOCAL_CITY})` : ""), lot.auction, lot.lotNumber && `лот ${lot.lotNumber}`].filter(Boolean).join(", ");
  return `<b>${esc(`${lot.make} ${lot.model}`)}</b>${lot.chassis ? ` (${esc(lot.chassis)})` : ""}\n${facts.join(" · ")}\n${esc(place)}\n<a href="${esc(lot.url)}">Открыть лот</a>`;
}

/** Делит ответ на сообщения, не разрывая лоты: у Telegram предел 4096 знаков. */
export function buildMessages(header: string, lots: Lot[]): string[] {
  const messages: string[] = [];
  let current = esc(header);
  for (const block of lots.map(formatLot)) {
    if (current.length + block.length + 2 > LIMIT) {
      messages.push(current);
      current = block;
    } else current += `\n\n${block}`;
  }
  return [...messages, current];
}
