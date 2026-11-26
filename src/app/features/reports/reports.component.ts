import { Component, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';

type ReportStatus = 'Open' | 'In progress' | 'Resolved' | 'Breached';
interface ReportCase { reference: string; customer: string; subject: string; category: string; priority: 'Low' | 'Medium' | 'High' | 'Critical'; status: ReportStatus; owner: string; received: string; sla: string; }

@Component({ selector: 'app-reports', standalone: true, imports: [CommonModule, FormsModule], templateUrl: './reports.component.html', styleUrls: ['./reports.component.scss'] })
export class ReportsComponent {
  readonly query = signal('');
  readonly status = signal<'All' | ReportStatus>('All');
  readonly period = signal('Last 30 days');
  readonly rows = signal<ReportCase[]>([
    { reference: 'MCB-24018', customer: 'Ayesha Khan', subject: 'ATM cash withdrawal dispute', category: 'Cards & ATM', priority: 'High', status: 'In progress', owner: 'Operations', received: '24 Nov 2026', sla: '06h 24m' },
    { reference: 'MCB-24017', customer: 'Hassan Raza', subject: 'IBFT transfer not received', category: 'Transfers', priority: 'Critical', status: 'Breached', owner: 'Digital Banking', received: '24 Nov 2026', sla: 'Breached' },
    { reference: 'MCB-24016', customer: 'Sara Ahmed', subject: 'Debit card replacement request', category: 'Cards & ATM', priority: 'Medium', status: 'Open', owner: 'Customer Care', received: '23 Nov 2026', sla: '18h 10m' },
    { reference: 'MCB-24015', customer: 'Bilal Shah', subject: 'Account statement request', category: 'Accounts', priority: 'Low', status: 'Resolved', owner: 'Branch Operations', received: '22 Nov 2026', sla: 'Met' },
    { reference: 'MCB-24014', customer: 'Fatima Ali', subject: 'Mobile app login issue', category: 'Digital Banking', priority: 'High', status: 'In progress', owner: 'Digital Banking', received: '22 Nov 2026', sla: '08h 42m' },
    { reference: 'MCB-24013', customer: 'Usman Tariq', subject: 'Cheque book delivery follow-up', category: 'Accounts', priority: 'Medium', status: 'Open', owner: 'Branch Operations', received: '21 Nov 2026', sla: '1d 04h' },
  ]);
  readonly filteredRows = computed(() => { const term = this.query().trim().toLowerCase(); return this.rows().filter(row => (this.status() === 'All' || row.status === this.status()) && (!term || Object.values(row).some(value => value.toLowerCase().includes(term)))); });
  readonly totalCases = computed(() => this.rows().length);
  readonly openCases = computed(() => this.rows().filter(row => row.status === 'Open' || row.status === 'In progress').length);
  readonly breachedCases = computed(() => this.rows().filter(row => row.status === 'Breached').length);
  readonly resolvedCases = computed(() => this.rows().filter(row => row.status === 'Resolved').length);
  exportExcel(): void { const records = this.filteredRows().map(({ reference, customer, subject, category, priority, status, owner, received, sla }) => ({ 'Case reference': reference, Customer: customer, Subject: subject, Category: category, Priority: priority, Status: status, Owner: owner, Received: received, 'SLA remaining': sla })); const worksheet = XLSX.utils.json_to_sheet(records); worksheet['!cols'] = [16, 20, 34, 18, 12, 14, 20, 16, 16].map(wch => ({ wch })); const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, worksheet, 'Case report'); XLSX.writeFile(workbook, `mcb-case-report-${new Date().toISOString().slice(0, 10)}.xlsx`); }
}
