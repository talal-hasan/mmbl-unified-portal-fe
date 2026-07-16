import { Component, Input, Output, EventEmitter, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { IdentifierParserService, IdentifierType, ParseResult } from '../identifier-parser.service';

export interface IdentifierRow {
  id: string;
  value: string;
  valid: boolean;
  ocrMatch?: number;     // OCR confidence if it came from extraction
  source: 'ocr' | 'manual' | 'drop' | 'paste';
}

@Component({
  selector: 'app-identifier-table',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule, MatTooltipModule],
  templateUrl: './identifier-table.html',
  styleUrl: './identifier-table.scss',
})
export class IdentifierTable {
  @Input() type: IdentifierType = 'cnic';
  @Input() label = 'CNIC / Identity Numbers';
  @Input() icon = 'fingerprint';
  @Input() rows: IdentifierRow[] = [];
  @Output() rowsChange = new EventEmitter<IdentifierRow[]>();

  private parser   = inject(IdentifierParserService);
  private snackBar  = inject(MatSnackBar);

  isDragOver = signal(false);

  // Confirm popover state (shown only for non-trivial imports)
  pendingResult = signal<ParseResult | null>(null);

  // ── Manual row management ────────────────────────────────────────────────────
  addRow(): void {
    const newRow: IdentifierRow = {
      id: this.uid(), value: '', valid: false, source: 'manual',
    };
    this.rows = [...this.rows, newRow];
    this.emit();
  }

  deleteRow(id: string): void {
    this.rows = this.rows.filter(r => r.id !== id);
    this.emit();
  }

  onCellEdit(row: IdentifierRow, value: string): void {
    const normalized = this.parser.normalize(value, this.type);
    row.value = normalized;
    row.valid = this.parser.validate(normalized, this.type);
    this.emit();
  }

  // ── Drag & drop ───────────────────────────────────────────────────────────────
  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }
  onDragLeave(): void { this.isDragOver.set(false); }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    const text = event.dataTransfer?.getData('text/plain') ?? '';
    if (text) this.ingest(text, 'drop');
  }

  // ── Paste (when the table or a cell is focused) ────────────────────────────────
  onPaste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (text && /\r?\n/.test(text)) {
      // Multi-line paste → intercept and route through parser
      event.preventDefault();
      this.ingest(text, 'paste');
    }
    // Single-line paste falls through to normal input behaviour
  }

  // ── Core ingest: parse → decide trivial vs confirm ──────────────────────────────
  private ingest(text: string, source: 'drop' | 'paste'): void {
    const existing = this.rows.map(r => r.value).filter(Boolean);
    const result = this.parser.parse(text, this.type, existing);

    if (result.values.length === 0) {
      this.snackBar.open('Nothing to import', 'Close', { duration: 2000 });
      return;
    }

    if (this.parser.isTrivial(result)) {
      // Instant import for the easy single-value case
      this.applyImport(result, source);
    } else {
      // Show confirm popover for multi-row / invalid / duplicate cases
      this.pendingResult.set(result);
    }
  }

  confirmImport(): void {
    const result = this.pendingResult();
    if (result) this.applyImport(result, 'drop');
    this.pendingResult.set(null);
  }

  cancelImport(): void {
    this.pendingResult.set(null);
  }

  private applyImport(result: ParseResult, source: 'ocr'|'manual'|'drop'|'paste'): void {
    // Append valid, non-duplicate values as new rows (append + dedupe, per agreed design)
    const toAdd = result.values
      .filter(v => v.valid && !v.duplicate)
      .map(v => ({ id: this.uid(), value: v.normalized, valid: true, source } as IdentifierRow));

    if (toAdd.length === 0) {
      this.snackBar.open('No new valid values to add', 'Close', { duration: 2500 });
      return;
    }

    // Replace any empty manual rows first, then append the rest
    const emptyRows = this.rows.filter(r => !r.value);
    const filledRows = this.rows.filter(r => r.value);
    const merged = [...filledRows];
    let addIdx = 0;
    // reuse empties
    for (let i = 0; i < emptyRows.length && addIdx < toAdd.length; i++) {
      merged.push(toAdd[addIdx++]);
    }
    // append remaining
    while (addIdx < toAdd.length) merged.push(toAdd[addIdx++]);

    this.rows = merged;
    this.emit();

    const skipped = result.duplicateCount + result.invalidCount;
    const msg = skipped > 0
      ? `Added ${toAdd.length} · skipped ${skipped} (${result.duplicateCount} dup, ${result.invalidCount} invalid)`
      : `Added ${toAdd.length} ${this.label}`;
    this.snackBar.open(msg, 'Close', { duration: 3500 });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────────
  readonly validCount = computed(() => this.rows.filter(r => r.valid).length);

  trackById(_i: number, r: IdentifierRow): string { return r.id; }

  private uid(): string { return `${this.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`; }
  private emit(): void { this.rowsChange.emit([...this.rows]); }
}