import { Injectable } from '@angular/core';

/**
 * IdentifierParserService
 *
 * Parses dropped / pasted text into normalized, validated multi-value rows
 * for the CNIC / Mobile / Account identifier tables.
 *
 * Handles all scenarios from simple single-value to tabular multi-column OCR blocks:
 *  - single value          → 1 row
 *  - multi-line value       → N rows
 *  - delimited table (tab/comma/pipe) → N rows × M columns
 *  - normalization per type (CNIC dashes, phone country code)
 *  - validation per type (regex)
 *  - dedupe against existing values
 */

export type IdentifierType = 'cnic' | 'mobile' | 'account';

// Broader classification including 'name' — used by the Subjects table to
// auto-route a dropped/tray value into the right column (CNIC/Contact/
// Account/Name), rather than requiring the user to pick a target manually.
export type ClassifiedType = IdentifierType | 'name';

export interface ParsedValue {
  raw: string;          // original text as selected
  normalized: string;   // cleaned/normalized value
  valid: boolean;       // passes the type's validation
  duplicate: boolean;   // already present in target table
  reason?: string;      // why invalid (for tooltip)
}

export interface ParseResult {
  values: ParsedValue[];
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  isTabular: boolean;        // detected a delimiter → multi-column
  columns?: string[][];      // when tabular: rows split into columns
}

@Injectable({ providedIn: 'root' })
export class IdentifierParserService {

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Parse a block of dropped/pasted text for a given identifier type,
   * deduping against the existing values already in that table.
   */
  parse(text: string, type: IdentifierType, existing: string[] = []): ParseResult {
    const cleanedExisting = new Set(existing.map(v => this.normalize(v, type)));

    // Split into lines, drop blank lines
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);

    // Detect tabular: any line containing tab, comma, or pipe with >1 segment
    const delimiter = this.detectDelimiter(lines);
    const isTabular = !!delimiter;

    let columns: string[][] | undefined;
    let candidateValues: string[];

    if (isTabular && delimiter) {
      // Split each line into columns
      columns = lines.map(l => l.split(delimiter).map(c => c.trim()));
      // Pick the column that best matches this identifier type
      const colIdx = this.bestColumnFor(columns, type);
      candidateValues = columns.map(row => row[colIdx] ?? '');
    } else {
      candidateValues = lines;
    }

    const seenInThisBatch = new Set<string>();
    const values: ParsedValue[] = candidateValues
      .filter(v => v.length > 0)
      .map(raw => {
        const normalized = this.normalize(raw, type);
        const valid = this.validate(normalized, type);
        const dupExisting = cleanedExisting.has(normalized);
        const dupBatch = seenInThisBatch.has(normalized);
        if (!dupBatch) seenInThisBatch.add(normalized);
        return {
          raw,
          normalized,
          valid,
          duplicate: dupExisting || dupBatch,
          reason: valid ? undefined : this.invalidReason(type),
        };
      });

    return {
      values,
      validCount:     values.filter(v => v.valid && !v.duplicate).length,
      invalidCount:   values.filter(v => !v.valid).length,
      duplicateCount: values.filter(v => v.duplicate).length,
      isTabular,
      columns,
    };
  }

  /** Whether this drop/paste is "trivial" (1 valid row, no issues) → skip confirm popover */
  isTrivial(result: ParseResult): boolean {
    return result.values.length === 1 && result.validCount === 1 && result.duplicateCount === 0;
  }

  /**
   * Classify a single raw text fragment by shape — used by the Subjects
   * table (draft case detail) to auto-route a dropped/tray value into the
   * right column without the user manually picking a target type.
   * Falls back to 'name' when the value doesn't match any identifier shape
   * (a reasonable default since names are free text with no fixed format).
   */
  classify(raw: string): ClassifiedType {
    const v = raw.trim();
    if (!v) return 'name';

    if (this.validate(this.normalize(v, 'cnic'), 'cnic')) return 'cnic';
    if (this.validate(this.normalize(v, 'mobile'), 'mobile')) return 'mobile';
    if (this.validate(this.normalize(v, 'account'), 'account')) return 'account';

    // Heuristic pre-checks for near-matches before falling back to 'name' —
    // catches cases like a CNIC missing one digit from an OCR misread,
    // still routed as the intended type (just flagged invalid) rather than
    // wrongly bucketed as a name.
    const digitsOnly = v.replace(/\D/g, '');
    if (digitsOnly.length >= 10 && digitsOnly.length <= 15 && /^\+?92|^0/.test(v.replace(/[\s-]/g, ''))) {
      return 'mobile';
    }
    if (digitsOnly.length >= 11 && digitsOnly.length <= 13) return 'cnic';
    if (/^PK\d{2}/i.test(v.replace(/\s/g, '')) || digitsOnly.length >= 10) return 'account';

    return 'name';
  }

  // ── Normalization (FRS FV-01, FV-02) ────────────────────────────────────────

  normalize(value: string, type: IdentifierType): string {
    const v = value.trim();
    switch (type) {
      case 'cnic': {
        // Store with dashes: 42101-1234567-1
        const digits = v.replace(/\D/g, '');
        if (digits.length === 13) {
          return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
        }
        return v; // leave as-is if not 13 digits (validation will flag it)
      }
      case 'mobile': {
        // Normalize to 03XXXXXXXXXX (local) — strip +92 / 92 / spaces / dashes
        let digits = v.replace(/[\s\-()]/g, '');
        digits = digits.replace(/^\+?92/, '0');
        return digits;
      }
      case 'account': {
        // Accounts (IBAN/PK..) — uppercase, strip spaces
        return v.replace(/\s/g, '').toUpperCase();
      }
    }
  }

  // ── Validation ──────────────────────────────────────────────────────────────

  validate(normalized: string, type: IdentifierType): boolean {
    switch (type) {
      case 'cnic':
        return /^\d{5}-\d{7}-\d$/.test(normalized);
      case 'mobile':
        // Local 03XXXXXXXXXX (11 digits) — FRS FV-01 customer context
        return /^03\d{9}$/.test(normalized);
      case 'account':
        // PK IBAN (24 chars) OR a plain 10–20 digit account number
        return /^PK\d{2}[A-Z]{4}\d{16}$/.test(normalized) || /^\d{10,20}$/.test(normalized);
    }
  }

  // ── Free-text scanning (for highlighting identifier-shaped substrings) ─────

  /**
   * Scans a block of free text (email body / OCR extracted text) for
   * substrings that LOOK like a CNIC, phone number, or account/IBAN —
   * returns each match with its position, raw text, and classified type.
   * Names are deliberately not scanned here — free-text name detection via
   * regex is too unreliable and would produce excessive false positives;
   * only structured, shape-based identifiers are highlighted.
   *
   * Matches are non-overlapping — earlier patterns in the priority list
   * "claim" their character range so a later, looser pattern can't also
   * match inside it (e.g. a dashed CNIC won't also get flagged by the
   * bare-digit-run account fallback).
   */
  findCandidates(text: string): { start: number; end: number; raw: string; type: IdentifierType }[] {
    if (!text) return [];

    const patterns: { type: IdentifierType; regex: RegExp }[] = [
      { type: 'cnic',    regex: /\b\d{5}-\d{7}-\d\b/g },                              // dashed CNIC — strongest signal
      { type: 'account', regex: /\bPK\d{2}[A-Z]{4}\d{16}\b/gi },                       // IBAN
      { type: 'mobile',  regex: /(?:\+92[-\s]?|0)3\d{2}[-\s]?\d{7}\b/g },              // 03XXXXXXXXX / +92-3XX-XXXXXXX
      { type: 'cnic',    regex: /\b\d{13}\b/g },                                       // bare 13-digit — CNIC-shaped
      { type: 'account', regex: /\b\d{10,20}\b/g },                                    // bare long digit run — account-shaped
    ];

    const claimed: { start: number; end: number }[] = [];
    const results: { start: number; end: number; raw: string; type: IdentifierType }[] = [];

    for (const { type, regex } of patterns) {
      let m: RegExpExecArray | null;
      regex.lastIndex = 0;
      while ((m = regex.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const overlaps = claimed.some(c => start < c.end && end > c.start);
        if (!overlaps) {
          claimed.push({ start, end });
          results.push({ start, end, raw: m[0], type });
        }
      }
    }

    return results.sort((a, b) => a.start - b.start);
  }

  private invalidReason(type: IdentifierType): string {
    return {
      cnic:    'Expected 13-digit CNIC (XXXXX-XXXXXXX-X)',
      mobile:  'Expected mobile in 03XXXXXXXXXX format',
      account: 'Expected PK IBAN or 10–20 digit account number',
    }[type];
  }

  // ── Tabular detection helpers ─────────────────────────────────────────────────

  private detectDelimiter(lines: string[]): string | RegExp | null {
    if (lines.length === 0) return null;
    // Prefer tab, then pipe, then comma — only if it consistently splits lines into >1 part
    const candidates: (string | RegExp)[] = ['\t', '|', ','];
    for (const delim of candidates) {
      const splitCounts = lines.map(l => l.split(delim).length);
      const allMulti = splitCounts.every(c => c > 1);
      if (allMulti) return delim;
    }
    // Multi-space columns (OCR often uses runs of spaces)
    const spaceSplit = lines.map(l => l.split(/\s{2,}/).length);
    if (spaceSplit.every(c => c > 1)) return /\s{2,}/;
    return null;
  }

  /** Pick the column index whose values best match the target type */
  private bestColumnFor(rows: string[][], type: IdentifierType): number {
    const colCount = Math.max(...rows.map(r => r.length));
    let bestIdx = 0;
    let bestScore = -1;
    for (let c = 0; c < colCount; c++) {
      let score = 0;
      for (const row of rows) {
        const cell = row[c] ?? '';
        if (this.validate(this.normalize(cell, type), type)) score++;
      }
      if (score > bestScore) { bestScore = score; bestIdx = c; }
    }
    return bestIdx;
  }
}
