import { localDate } from "./dates";
import { fetchLots, matches, SiteError, type Credentials, type RawLot, type SessionStore, type SiteResult } from "./dvline";
import type { Lot, Query } from "./types";

export const DAILY_LIMIT = 30;
const CACHE_SECONDS = 30 * 60;

export interface Store extends SessionStore {
  put(key: string, value: string, options?: { expirationTtl: number }): Promise<void>;
}

export interface SearchResult extends Omit<SiteResult, "lots"> {
  lots: Lot[];
  /** Заполнено, если ответ взят из памяти: время, когда данные получены с сайта */
  cachedAt?: Date;
}

interface Cached {
  at: number;
  result: SiteResult;
}

/** Только то, что уходит на сайт: остальные фильтры применяются к сохранённым лотам. */
const cacheKey = (q: Query) => `lots:${JSON.stringify([q.make, q.model, q.yearFrom ?? 0, q.yearTo ?? 0, q.gearbox ?? "", q.days])}`;

async function readCache(store: Store, key: string, now: Date): Promise<Cached | null> {
  const saved = await store.get(key);
  if (!saved) return null;
  const cached = JSON.parse(saved) as Cached;
  return now.getTime() - cached.at < CACHE_SECONDS * 1000 ? cached : null;
}

/** Сбой записи в хранилище не должен лишать пользователя ответа. */
async function save(store: Store, key: string, value: string, expirationTtl: number): Promise<void> {
  try {
    await store.put(key, value, { expirationTtl });
  } catch (e) {
    console.error(`Не удалось сохранить ${key}`, e);
  }
}

/** Неудачные поиски тоже считаются: они тоже обращаются к сайту. */
async function spendSearch(store: Store, now: Date): Promise<void> {
  const key = `searches:${localDate(now)}`;
  const used = Number(await store.get(key)) || 0;
  if (used >= DAILY_LIMIT) {
    throw new SiteError(`Лимит на сегодня исчерпан: ${DAILY_LIMIT} поисков. Он обновится в 00:00 по Барнаулу. Запросы за последние 30 минут можно повторять без слова «обнови».`);
  }
  await save(store, key, String(used + 1), 2 * 86_400);
}

export async function searchLots(
  q: Query,
  creds: Credentials,
  store: Store,
  now = new Date(),
  onSiteSearch: () => Promise<void> = async () => {},
): Promise<SearchResult> {
  const key = cacheKey(q);
  const cached = q.refresh ? null : await readCache(store, key, now);
  let result = cached?.result;
  if (!result) {
    await spendSearch(store, now);
    await onSiteSearch();
    result = await fetchLots(q, creds, store);
    await save(store, key, JSON.stringify({ at: now.getTime(), result } satisfies Cached), CACHE_SECONDS);
  }
  const order = (l: RawLot) => `${l.date} ${l.time ?? ""}`;
  const lots = result.lots.filter((lot) => matches(lot, q, now)).sort((a, b) => order(a).localeCompare(order(b)));
  return { ...result, lots, cachedAt: cached ? new Date(cached.at) : undefined };
}
