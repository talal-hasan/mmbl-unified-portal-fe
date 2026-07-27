import { Component, inject, input, output, signal, computed, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { DraftDetailService } from '../../../features/draft-queue/draft-detail/draft-detail.service';

export interface CaseTag {
  id: number;
  name: string;
}

@Component({
  selector: 'app-tag-picker',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  templateUrl: './tag-picker.component.html',
  styleUrl: './tag-picker.component.scss',
})
export class TagPickerComponent implements OnInit {
  protected svc = inject(DraftDetailService);

  /** Tags already attached to this case */
  selected = input<CaseTag[]>([]);
  selectedChange = output<CaseTag[]>();
  disabled = input(false);

  open = signal(false);
  query = '';
  creating = signal(false);

  ngOnInit(): void {
    this.svc.loadTags();
  }

  filteredAvailable = computed(() => {
    const q = this.query.trim().toLowerCase();
    const selectedIds = new Set(this.selected().map(t => t.id));
    return this.svc.tags()
      .filter(t => !selectedIds.has(t.id))
      .filter(t => !q || t.name.toLowerCase().includes(q));
  });

  exactMatchExists = computed(() => {
    const q = this.query.trim().toLowerCase();
    if (!q) return true;
    return this.svc.tags().some(t => t.name.toLowerCase() === q);
  });

  toggleOpen(): void {
    if (this.disabled()) return;
    this.open.update(v => !v);
    if (this.open()) this.svc.loadTags();
  }

  close(): void {
    this.open.set(false);
    this.query = '';
  }

  addTag(tag: CaseTag): void {
    if (this.selected().some(t => t.id === tag.id)) return;
    this.selectedChange.emit([...this.selected(), tag]);
    this.query = '';
  }

  removeTag(tag: CaseTag): void {
    this.selectedChange.emit(this.selected().filter(t => t.id !== tag.id));
  }

  createAndAdd(): void {
    const name = this.query.trim();
    if (!name || this.creating()) return;
    this.creating.set(true);
    this.svc.createTag(name).subscribe(res => {
      this.creating.set(false);
      if (res?.data) {
        this.addTag({ id: res.data.tagId, name: res.data.tagName });
      }
    });
  }
}
