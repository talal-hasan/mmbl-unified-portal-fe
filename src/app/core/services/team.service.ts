import { Injectable, signal } from '@angular/core';

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  title: string;
}

/**
 * Team roster shown on the manager dashboard.
 *
 * NOTE: There is no Users/team-management endpoint in the current backend
 * Swagger contract. Until one exists, this persists to localStorage so the
 * "add a team member" flow is usable today. Swap load()/add()/remove() for
 * real HTTP calls once a Users API ships.
 */
@Injectable({ providedIn: 'root' })
export class TeamService {
  private readonly storageKey = 'mmbl.teamRoster.v1';

  readonly members = signal<TeamMember[]>(this.readFromStorage());

  private readFromStorage(): TeamMember[] {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as TeamMember[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private persist(list: TeamMember[]): void {
    try { localStorage.setItem(this.storageKey, JSON.stringify(list)); } catch { /* storage unavailable */ }
  }

  add(name: string, email: string, title: string): void {
    if (!name.trim() || !email.trim()) return;
    const next = [...this.members(), { id: crypto.randomUUID(), name: name.trim(), email: email.trim(), title: title.trim() || 'Team Member' }];
    this.members.set(next);
    this.persist(next);
  }

  remove(id: string): void {
    const next = this.members().filter(m => m.id !== id);
    this.members.set(next);
    this.persist(next);
  }
}
