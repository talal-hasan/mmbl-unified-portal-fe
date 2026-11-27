import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';
import { CasesService } from '../cases/cases.service';

type ReportStatus = 'Open' | 'In progress' | 'Resolved' | 'Breached';
interface ReportCase { reference: string; customer: string; subject: string; category: string; priority: 'Low' | 'Medium' | 'High' | 'Critical'; status: ReportStatus; owner: string; received: string; sla: string; }

@Component({ selector: 'app-reports', standalone: true, imports: [CommonModule, FormsModule], templateUrl: './reports.component.html', styleUrls: ['./reports.component.scss'] })
export class ReportsComponent implements OnInit {
  private readonly casesService = inject(CasesService);
  readonly query = signal('');
  readonly status = signal<'All' | ReportStatus>('All');
  readonly period = signal('Last 30 days');
  // Reports use the same live case source as the dashboard. A CLOSED lifecycle
  // case is deliberately presented as Resolved/Completed to the portal user.
  readonly rows = computed<ReportCase[]>(() => this.casesService.cases().map(caseItem => ({
    reference: caseItem.wo,
    customer: '—',
    subject: caseItem.title,
    category: caseItem.category,
    priority: caseItem.priority,
    status: caseItem.caseStatus === 'Closed' || caseItem.status === 'Completed'
      ? 'Resolved'
      : caseItem.tatBreached || caseItem.status === 'Breached'
        ? 'Breached'
        : caseItem.status === 'Working' ? 'In progress' : 'Open',
    owner: caseItem.assignedTo?.name || 'Unassigned',
    received: caseItem.startDate,
    sla: caseItem.tatBreached ? 'Breached' : caseItem.tatRemaining || '—',
  })));
  ngOnInit(): void { this.casesService.loadConfirmedCases(); }
  readonly filteredRows = computed(() => { const term = this.query().trim().toLowerCase(); return this.rows().filter(row => (this.status() === 'All' || row.status === this.status()) && (!term || Object.values(row).some(value => value.toLowerCase().includes(term)))); });
  readonly totalCases = computed(() => this.rows().length);
  readonly openCases = computed(() => this.rows().filter(row => row.status === 'Open' || row.status === 'In progress').length);
  readonly breachedCases = computed(() => this.rows().filter(row => row.status === 'Breached').length);
  readonly resolvedCases = computed(() => this.rows().filter(row => row.status === 'Resolved').length);
  exportExcel(): void { const records = this.filteredRows().map(({ reference, customer, subject, category, priority, status, owner, received, sla }) => ({ 'Case reference': reference, Customer: customer, Subject: subject, Category: category, Priority: priority, Status: status, Owner: owner, Received: received, 'SLA remaining': sla })); const worksheet = XLSX.utils.json_to_sheet(records); worksheet['!cols'] = [16, 20, 34, 18, 12, 14, 20, 16, 16].map(wch => ({ wch })); const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, worksheet, 'Case report'); XLSX.writeFile(workbook, `mcb-case-report-${new Date().toISOString().slice(0, 10)}.xlsx`); }
}
