import { Injectable, signal } from '@angular/core';

export interface Holiday {
  id: string;
  date: string;   // ISO yyyy-MM-dd
  name: string;
}

/**
 * Holiday list — used to exclude non-business days from TAT breach calculations.
 *
 * NOTE: There is no holiday-list endpoint in the current backend Swagger contract
 * (only case-management/tags/categories/departments exist). Until one is added,
 * this is persisted to localStorage as a client-side source of truth so the
 * feature is usable today. Swap `load()`/`add()`/`remove()` for real HTTP calls
 * once the backend ships an endpoint — the signal-based public API here is
 * designed not to need call-site changes when that happens.
 */
@Injectable({ providedIn: 'root' })
export class HolidayService {
  private readonly storageKey = 'mmbl.holidayList.v1';

  readonly holidays = signal<Holiday[]>(this.readFromStorage());

  private readonly holidayDateSet = () => new Set(this.holidays().map(h => h.date));

  private readFromStorage(): Holiday[] {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as Holiday[];
      return Array.isArray(parsed) ? parsed.sort((a, b) => a.date.localeCompare(b.date)) : [];
    } catch {
      return [];
    }
  }

  private persist(list: Holiday[]): void {
    try { localStorage.setItem(this.storageKey, JSON.stringify(list)); } catch { /* storage unavailable */ }
  }

  add(date: string, name: string): void {
    if (!date || !name.trim()) return;
    if (this.holidays().some(h => h.date === date)) return; // no duplicate dates
    const next = [...this.holidays(), { id: crypto.randomUUID(), date, name: name.trim() }]
      .sort((a, b) => a.date.localeCompare(b.date));
    this.holidays.set(next);
    this.persist(next);
  }

  remove(id: string): void {
    const next = this.holidays().filter(h => h.id !== id);
    this.holidays.set(next);
    this.persist(next);
  }

  isHoliday(date: string): boolean {
    return this.holidayDateSet().has(date);
  }

  /** Counts business days (Mon–Fri, excluding holidays) between two ISO dates, inclusive of start, exclusive of end. */
  businessDaysBetween(startIso: string, endIso: string): number {
    const start = new Date(startIso);
    const end = new Date(endIso);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;
    let count = 0;
    const cursor = new Date(start);
    while (cursor < end) {
      const day = cursor.getDay();
      const iso = cursor.toISOString().slice(0, 10);
      if (day !== 0 && day !== 6 && !this.isHoliday(iso)) count++;
      cursor.setDate(cursor.getDate() + 1);
    }
    return count;
  }
}
