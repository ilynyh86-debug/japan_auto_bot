export type Drive = "4wd" | "2wd";
export type Gearbox = "at" | "mt";

export interface Query {
  make: string;
  model: string;
  yearFrom?: number;
  yearTo?: number;
  drive?: Drive;
  gearbox?: Gearbox;
  chassis?: string;
  gradeFrom?: number;
  mileageTo?: number;
  /** Искать на сайте, даже если есть сохранённый ответ */
  refresh?: boolean;
  /** 1 = понедельник … 7 = воскресенье; пустой список = вся неделя */
  days: number[];
}

export interface Lot {
  make: string;
  model: string;
  year?: number;
  mileageKm?: number;
  grade?: string;
  chassis?: string;
  auction?: string;
  lotNumber?: string;
  /** YYYY-MM-DD по японскому времени */
  date: string;
  /** Время торгов HH:MM по Японии */
  time?: string;
  url: string;
}
