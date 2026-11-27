import { Component, OnInit, ViewChild, ElementRef, AfterViewInit, OnDestroy, effect, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSelectModule } from '@angular/material/select';
import { MatRippleModule } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { SelectionModel } from '@angular/cdk/collections';
import { CdkDragDrop, DragDropModule, moveItemInArray, transferArrayItem } from '@angular/cdk/drag-drop';
import { FormsModule } from '@angular/forms';
import { Chart, registerables } from 'chart.js';
import { WorkOrder } from './cases.models';
import { CasesService } from './cases.service';

Chart.register(...registerables);

export interface CaseStats {
  assigned: number;
  working: number;
  completed: number;
  breached: number;
}

@Component({
  selector: 'app-cases',
  standalone: true,
  imports: [
    CommonModule,
    MatTableModule,
    MatSortModule,
    MatCheckboxModule,
    MatInputModule,
    MatFormFieldModule,
    MatIconModule,
    MatButtonModule,
    MatChipsModule,
    MatMenuModule,
    MatTooltipModule,
    MatSelectModule,
    MatRippleModule,
    MatDatepickerModule,
    MatNativeDateModule,
    FormsModule,
    DragDropModule,
  ],
  templateUrl: './cases.component.html',
  styleUrl: './cases.component.scss'
})
export class CasesComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('progressChart') progressChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild(MatSort) sort!: MatSort;

  displayedColumns: string[] = [
    'select',
    'wo',
    'title',
    'caseStatus',
    'assignedTo',
    'startDate',
    'dueDate',
    'category',
    'priority',
    'location',
    'asset'
  ];

  dataSource: MatTableDataSource<WorkOrder>;
  selection = new SelectionModel<WorkOrder>(true, []);

  // View mode
  viewMode: 'list' | 'grid' | 'kanban' = 'list';

  // ERPNext-style Load More pagination
  readonly pageSizeOptions: number[] = [20, 50, 100, 500];
  pageSize: number = 20;
  visibleCount: number = 20;
  isLoadingMore: boolean = false;

  // Filter values
  searchValue = '';
  assignedToFilter = '';
  locationFilter = '';
  priorityFilter = '';

  // Date range filter
  dateRange: 'today' | 'week' | 'quarter' | 'custom' = 'week';
  startDate: Date | null = null;
  endDate: Date | null = null;

  // Statistics
  stats: CaseStats = {
    assigned: 0,
    working: 0,
    completed: 0,
    breached: 0
  };

  private chart?: Chart;

  workOrders: WorkOrder[] = [];
  readonly casesLoading;
  readonly casesError;
  breachedOnly = signal(false);
  ongoingOnly = signal(false);

  constructor(private casesService: CasesService, private route: ActivatedRoute, private router: Router) {
    this.casesLoading = this.casesService.casesLoading;
    this.casesError   = this.casesService.casesError;
    this.dataSource = new MatTableDataSource(this.workOrders);
    effect(() => {
      const all = this.casesService.cases();
      this.workOrders = this.breachedOnly()
        ? all.filter(w => w.tatBreached)
        : this.ongoingOnly() ? all.filter(w => w.status === 'Working') : all;
      this.dataSource.data = this.workOrders;
      this.calculateStats();
      this.createProgressChart();
    });
  }

  ngOnInit() {
    this.route.queryParamMap.subscribe(params => {
      this.breachedOnly.set(params.get('filter') === 'breached');
      this.ongoingOnly.set(params.get('filter') === 'ongoing');
    });
    this.casesService.loadConfirmedCases();
    this.calculateStats();
    this.dataSource.sortingDataAccessor = (item, property) => {
      switch (property) {
        case 'assignedTo':
          return item.assignedTo.name;
        case 'startDate':
          // startDate is display-formatted ("25 Jul 26"); sort chronologically via the raw ISO value
          return item.startDateRaw ? new Date(item.startDateRaw).getTime() : 0;
        default:
          return (item as any)[property];
      }
    };
    this.dataSource.filterPredicate = this.createFilter();
  }

  ngAfterViewInit() {
    this.dataSource.sort = this.sort;
    setTimeout(() => this.createProgressChart(), 100);
  }

  ngOnDestroy() {
    if (this.chart) {
      this.chart.destroy();
    }
  }

  // Calculate statistics
  calculateStats() {
    this.stats.assigned = this.workOrders.filter(w => w.status === 'Assigned').length;
    this.stats.working = this.workOrders.filter(w => w.status === 'Working').length;
    this.stats.completed = this.workOrders.filter(w => w.status === 'Completed' || w.caseStatus === 'Closed').length;
    this.stats.breached = this.workOrders.filter(w => w.status === 'Breached').length;
  }

  // Create progress chart
  createProgressChart() {
    if (!this.progressChart) return;

    const ctx = this.progressChart.nativeElement.getContext('2d');
    if (!ctx) return;

    if (this.chart) {
      this.chart.destroy();
    }

    this.chart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Assigned', 'Working', 'Completed', 'Breached'],
        datasets: [{
          data: [this.stats.assigned, this.stats.working, this.stats.completed, this.stats.breached],
          backgroundColor: [
            '#3b82f6',
            '#f59e0b',
            '#10b981',
            '#dc2626'
          ],
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              padding: 15,
              font: {
                size: 12,
                family: 'DM Sans'
              }
            }
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const label = context.label || '';
                const value = context.parsed;
                const total = context.dataset.data.reduce((a: number, b: number) => a + b, 0) as number;
                const percentage = ((value / total) * 100).toFixed(1);
                return `${label}: ${value} (${percentage}%)`;
              }
            }
          }
        }
      }
    });
  }

  // View mode
  setViewMode(mode: 'list' | 'grid' | 'kanban') {
    this.viewMode = mode;
  }

  // Filtering
  isAllSelected() {
    const numSelected = this.selection.selected.length;
    const numRows = this.dataSource.data.length;
    return numSelected === numRows;
  }

  masterToggle() {
    this.isAllSelected()
      ? this.selection.clear()
      : this.dataSource.data.forEach(row => this.selection.select(row));
  }

  onCheckboxClick(event: MouseEvent, row: WorkOrder) {
    event.stopPropagation();
    this.selection.toggle(row);
  }

  openWorkOrderDetail(row: WorkOrder) {
    this.router.navigate(['/cases', row.wo]);
  }

  applySearch(event: Event) {
    const filterValue = (event.target as HTMLInputElement).value;
    this.searchValue = filterValue.trim().toLowerCase();
    this.applyFilters();
  }

  createFilter(): (data: WorkOrder, filter: string) => boolean {
    return (data: WorkOrder, filter: string): boolean => {
      const searchTerms = JSON.parse(filter);

      const matchesSearch = !searchTerms.search ||
        data.wo.toLowerCase().includes(searchTerms.search) ||
        data.title.toLowerCase().includes(searchTerms.search) ||
        data.assignedTo.name.toLowerCase().includes(searchTerms.search) ||
        data.category.toLowerCase().includes(searchTerms.search) ||
        data.location.toLowerCase().includes(searchTerms.search) ||
        data.asset.toLowerCase().includes(searchTerms.search);

      const matchesAssignedTo = !searchTerms.assignedTo ||
        data.assignedTo.name.toLowerCase().includes(searchTerms.assignedTo);

      const matchesLocation = !searchTerms.location ||
        data.location.toLowerCase().includes(searchTerms.location);

      const matchesPriority = !searchTerms.priority ||
        data.priority.toLowerCase() === searchTerms.priority;

      return matchesSearch && matchesAssignedTo && matchesLocation && matchesPriority;
    };
  }

  applyFilters() {
    const filterValue = {
      search: this.searchValue,
      assignedTo: this.assignedToFilter.toLowerCase(),
      location: this.locationFilter.toLowerCase(),
      priority: this.priorityFilter.toLowerCase()
    };

    this.dataSource.filter = JSON.stringify(filterValue);
    // Reset pagination whenever filters change
    this.visibleCount = this.pageSize;
  }

  filterByAssignedTo(value: string) {
    this.assignedToFilter = value;
    this.applyFilters();
  }

  filterByLocation(value: string) {
    this.locationFilter = value;
    this.applyFilters();
  }

  filterByPriority(value: string) {
    this.priorityFilter = value;
    this.applyFilters();
  }

  clearFilters() {
    this.searchValue = '';
    this.assignedToFilter = '';
    this.locationFilter = '';
    this.priorityFilter = '';
    this.applyFilters();
    if (this.statusFilterSelection !== 'all') this.filterByStatus('all');
  }

  // ── Status filter — server-side, since the API now filters by status
  // itself (comma-separated: "confirmed", "closed", or "confirmed,closed") ──
  statusFilterSelection: 'all' | 'confirmed' | 'closed' = 'all';

  filterByStatus(selection: 'all' | 'confirmed' | 'closed'): void {
    this.statusFilterSelection = selection;
    const statuses: ('confirmed' | 'closed')[] =
      selection === 'all' ? ['confirmed', 'closed'] : [selection];
    this.casesService.loadConfirmedCases(true, statuses);
  }

  // Date range filter
  onDateRangeChange(range: 'today' | 'week' | 'quarter' | 'custom') {
    this.dateRange = range;
    if (range !== 'custom') {
      this.calculateStats();
      this.createProgressChart();
    }
  }

  onCustomDateChange() {
    if (this.startDate && this.endDate) {
      this.calculateStats();
      this.createProgressChart();
    }
  }

  // Kanban drag and drop
  dropKanban(event: CdkDragDrop<WorkOrder[]>, newStatus: 'Assigned' | 'Working' | 'Completed' | 'Breached') {
    if (event.previousContainer === event.container) {
      moveItemInArray(event.container.data, event.previousIndex, event.currentIndex);
    } else {
      transferArrayItem(
        event.previousContainer.data,
        event.container.data,
        event.previousIndex,
        event.currentIndex
      );

      const movedCase = event.container.data[event.currentIndex];
      const caseIndex = this.workOrders.findIndex(w => w.id === movedCase.id);
      if (caseIndex > -1) {
        this.workOrders[caseIndex].status = newStatus;
        this.dataSource.data = this.workOrders;
        this.calculateStats();
        this.createProgressChart();
      }
    }
  }

  getKanbanCases(status: string): WorkOrder[] {
    return this.dataSource.filteredData.filter(w => w.status === status);
  }

  getKanbanDropListIds(): string[] {
    return ['kanban-assigned', 'kanban-working', 'kanban-completed', 'kanban-breached'];
  }

  // Helpers
  getPriorityClass(priority: string): string {
    return `priority-${priority.toLowerCase()}`;
  }

  getPriorityColor(priority: string): string {
    switch (priority) {
      case 'Critical': return '#B91C1C';
      case 'High': return '#B45309';
      case 'Medium': return '#1D4ED8';
      case 'Low': return '#6b7280';
      default: return '#1D4ED8';
    }
  }

  getStatusColor(status: string): string {
    switch (status) {
      case 'Assigned': return '#3b82f6';
      case 'Working': return '#f59e0b';
      case 'Completed': return '#10b981';
      case 'Breached': return '#dc2626';
      default: return '#6b7280';
    }
  }

  isOverdue(workOrder: WorkOrder): boolean {
    return workOrder.status === 'Breached';
  }

  getTotalResults(): number {
    return this.dataSource.filteredData.length;
  }

  // ERPNext-style pagination helpers
  /**
   * mat-table is bound to this pre-sliced array (not the raw MatTableDataSource),
   * so Angular's built-in sort pipeline never runs on it — MatTableDataSource.filteredData
   * reflects filtering only, not sorting (sorting happens downstream in .connect(),
   * which nothing here subscribes to). Sort has to be applied by hand.
   */
  private get sortedFilteredData(): WorkOrder[] {
    const data = this.dataSource.filteredData;
    const sort = this.sort;
    if (!sort?.active || !sort.direction) return data;

    const accessor = this.dataSource.sortingDataAccessor;
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...data].sort((a, b) => {
      const valueA = accessor(a, sort.active);
      const valueB = accessor(b, sort.active);
      if (valueA == null && valueB == null) return 0;
      if (valueA == null) return -1 * dir;
      if (valueB == null) return 1 * dir;
      if (valueA < valueB) return -1 * dir;
      if (valueA > valueB) return 1 * dir;
      return 0;
    });
  }

  get visibleData(): WorkOrder[] {
    return this.sortedFilteredData.slice(0, this.visibleCount);
  }

  get hasMore(): boolean {
    return this.visibleCount < this.dataSource.filteredData.length;
  }

  get remainingCount(): number {
    return Math.max(0, this.dataSource.filteredData.length - this.visibleCount);
  }

  loadMore() {
    if (this.isLoadingMore || !this.hasMore) return;
    this.isLoadingMore = true;
    // Simulate async fetch — replace with real API call if needed
    setTimeout(() => {
      this.visibleCount = Math.min(
        this.visibleCount + this.pageSize,
        this.dataSource.filteredData.length
      );
      this.isLoadingMore = false;
    }, 300);
  }

  changePageSize(size: number) {
    this.pageSize = size;
    this.visibleCount = size;
  }

  getDisplayedResults(): string {
    const total = this.dataSource.filteredData.length;
    const shown = Math.min(this.visibleCount, total);
    if (total === 0) return '0 results';
    return `${shown} of ${total} results`;
  }
}
