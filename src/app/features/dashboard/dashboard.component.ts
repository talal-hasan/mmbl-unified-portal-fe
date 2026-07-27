import { Component, ElementRef, OnInit, ViewChild, AfterViewInit, OnDestroy, inject, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule, Router } from '@angular/router';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatListModule } from '@angular/material/list';
import { DragDropModule, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { Chart, registerables, ChartConfiguration } from 'chart.js';
import { Todo } from '../todo/todo';
import { CasesComponent } from '../cases/cases.component';
import { CasesService } from '../cases/cases.service';
import { DraftQueueService } from '../draft-queue/draft-queue.service';
import { AuthService } from '../../core/services/auth.service';
import { HolidayService } from '../../core/services/holiday.service';
import { TeamService } from '../../core/services/team.service';
import { DraftDetailService } from '../draft-queue/draft-detail/draft-detail.service';

Chart.register(...registerables);

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatCardModule,
    MatSelectModule,
    MatFormFieldModule,
    MatMenuModule,
    MatProgressBarModule,
    MatListModule,
    Todo,
    CasesComponent,
    DragDropModule
  ],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss', './dashboard-sections.scss']
})
export class DashboardComponent implements OnInit, AfterViewInit, OnDestroy {
  protected casesService = inject(CasesService);
  protected draftService = inject(DraftQueueService);
  protected authService  = inject(AuthService);
  protected holidayService = inject(HolidayService);
  protected teamService  = inject(TeamService);
  protected tagsService  = inject(DraftDetailService);

  @ViewChild('caseProgressChart') caseProgressChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('todoProgressChart') todoProgressChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('caseTrendChart') caseTrendChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('todoTrendChart') todoTrendChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('performanceChart') performanceChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('workloadChart') workloadChart?: ElementRef<HTMLCanvasElement>;

  // Tabs — "Team" only shown to users with the view-users permission (dashboard
  // used to default straight into the Cases list; Overview is now the landing tab)
  // "Command center" — Team + Holidays live inline in the Overview tab now,
  // not as separate tabs. Team panel is still gated by the view-users permission.
  baseTabs = ['Overview', 'Cases', 'Breached', 'Todos'];
  activeTab = 'Overview';

  get tabs(): string[] {
    return this.baseTabs;
  }

  get greetingName(): string {
    return this.authService.user()?.name ?? 'there';
  }

  get isManager(): boolean {
    return this.authService.hasPermission('view-users');
  }

  get userInitials(): string {
    const name = this.authService.user()?.name ?? '?';
    return name.split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  }

  get timeGreeting(): string {
    const h = new Date().getHours();
    if (h < 12) return 'Good Morning';
    if (h < 17) return 'Good Afternoon';
    return 'Good Evening';
  }

  get todayLabel(): string {
    return new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  // ── Real analytics data — computed from CasesService/DraftQueueService, not mocked ──
  get caseStats() {
    const cases = this.casesService.cases();
    return {
      assigned:  cases.filter(c => c.status === 'Assigned').length,
      working:   cases.filter(c => c.status === 'Working').length,
      completed: cases.filter(c => c.status === 'Completed').length,
      breached:  cases.filter(c => c.status === 'Breached' || c.tatBreached).length,
    };
  }

  get pendingDrafts(): number {
    return this.draftService.totalRecords();
  }

  // ── Operational KPI cards — drag-to-reorder, order persisted locally ──────
  private readonly kpiOrderKey = 'mmbl.dashboard.kpiOrder.v1';
  private kpiOrder = signal<string[]>(this.loadKpiOrder());

  private loadKpiOrder(): string[] {
    try {
      const raw = localStorage.getItem(this.kpiOrderKey);
      const parsed = raw ? JSON.parse(raw) as string[] : null;
      const defaults = ['active', 'pending', 'breached', 'completion'];
      return parsed && parsed.length === defaults.length ? parsed : defaults;
    } catch {
      return ['active', 'pending', 'breached', 'completion'];
    }
  }

  get kpiCards() {
    const defs: Record<string, { icon: string; iconColor: string; iconBg: string; value: string; label: string }> = {
      active: { icon: 'assignment', iconColor: '#F87171', iconBg: '#FEF2F2', value: String(this.casesService.totalRecords()), label: 'Active Cases' },
      pending: { icon: 'inbox', iconColor: '#EF4444', iconBg: '#FEE2E2', value: String(this.pendingDrafts), label: 'Pending Assignments' },
      breached: { icon: 'gpp_maybe', iconColor: '#991B1B', iconBg: '#FCE4E4', value: String(this.caseStats.breached), label: 'Breached Cases' },
      completion: {
        icon: 'done_all', iconColor: '#DC2626', iconBg: '#FEE2E2',
        value: (this.casesService.totalRecords() > 0 ? Math.round((this.caseStats.completed / this.casesService.totalRecords()) * 100) : 0) + '%',
        label: 'Completion Rate',
      },
    };
    return this.kpiOrder().map((key: string) => ({ key, ...defs[key] }));
  }

  dropKpi(event: CdkDragDrop<unknown>): void {
    const order = [...this.kpiOrder()];
    moveItemInArray(order, event.previousIndex, event.currentIndex);
    this.kpiOrder.set(order);
    try { localStorage.setItem(this.kpiOrderKey, JSON.stringify(order)); } catch { /* storage unavailable */ }
  }

  get highPriorityCount(): number {
    return this.casesService.cases().filter(c => c.priority === 'High' && c.status !== 'Completed').length;
  }

  get nearingBreachCount(): number {
    // "Nearing breach" = TAT remaining string exists, isn't already breached, and reads as a low number of hours left.
    return this.casesService.cases().filter(c => {
      if (c.tatBreached || !c.tatRemaining) return false;
      const m = c.tatRemaining.match(/^(\d+)h/);
      return !!m && Number(m[1]) <= 24;
    }).length;
  }

  /** Today's Focus — only the handful of things that actually need the user's attention right now */
  get todaysFocusItems() {
    const items: { icon: string; label: string; tone: 'critical' | 'warning' | 'info' | 'good' }[] = [];
    if (this.highPriorityCount > 0) {
      items.push({ icon: 'local_fire_department', label: `${this.highPriorityCount} High Priority Case${this.highPriorityCount === 1 ? '' : 's'}`, tone: 'critical' });
    }
    if (this.caseStats.breached > 0) {
      items.push({ icon: 'gpp_maybe', label: `${this.caseStats.breached} Breached Case${this.caseStats.breached === 1 ? '' : 's'}`, tone: 'critical' });
    }
    if (this.nearingBreachCount > 0) {
      items.push({ icon: 'warning', label: `${this.nearingBreachCount} SLA${this.nearingBreachCount === 1 ? '' : 's'} Nearing Breach`, tone: 'warning' });
    }
    if (this.pendingDrafts > 0) {
      items.push({ icon: 'mail', label: `${this.pendingDrafts} New Email${this.pendingDrafts === 1 ? '' : 's'}`, tone: 'info' });
    }
    if (items.length === 0) {
      items.push({ icon: 'task_alt', label: 'All caught up — nothing urgent today', tone: 'good' });
    }
    return items;
  }

  /** Real smart insight: cases with no update in 48+ hours (not completed/closed) */
  get staleCases() {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    return this.casesService.cases().filter(c => {
      if (c.status === 'Completed') return false;
      const ts = c.startDateRaw ? new Date(c.startDateRaw).getTime() : null;
      return ts !== null && ts < cutoff;
    });
  }

  get insights(): { icon: string; text: string }[] {
    const out: { icon: string; text: string }[] = [];
    if (this.staleCases.length > 0) {
      out.push({
        icon: 'schedule',
        text: `${this.staleCases.length} case${this.staleCases.length === 1 ? ' has' : 's have'} had no activity for more than 48 hours.`,
      });
    }
    if (this.caseStats.breached > 0) {
      out.push({
        icon: 'gpp_maybe',
        text: `${this.caseStats.breached} case${this.caseStats.breached === 1 ? ' is' : 's are'} currently breached and need immediate action.`,
      });
    }
    if (this.pendingDrafts > 5) {
      out.push({
        icon: 'inbox',
        text: `${this.pendingDrafts} drafts are waiting in the queue — consider triaging before they age.`,
      });
    }
    return out;
  }

  // ── Quick Actions ─────────────────────────────────────────────────────────
  quickAction(action: 'new-case' | 'drafts' | 'todos' | 'reports' | 'breached' | 'cases'): void {
    switch (action) {
      case 'new-case': this.router.navigate(['/draft-cases']); break;
      case 'drafts':   this.router.navigate(['/draft-cases']); break;
      case 'todos':    this.router.navigate(['/todos']); break;
      case 'reports':  this.router.navigate(['/reports']); break;
      case 'breached': this.router.navigate(['/cases'], { queryParams: { filter: 'breached' } }); break;
      case 'cases':    this.router.navigate(['/cases']); break;
    }
  }

  // ── My Work Queue — most recently touched cases (real data; "assignedTo"
  // filtering isn't possible yet since the list endpoint sends it as a
  // placeholder for every case — see known gap in cases.service.ts) ────────
  get recentCases() {
    return [...this.casesService.cases()]
      .sort((a, b) => new Date(b.startDateRaw ?? 0).getTime() - new Date(a.startDateRaw ?? 0).getTime())
      .slice(0, 5);
  }

  openCase(wo: string): void {
    this.router.navigate(['/cases', wo]);
  }

  // TODO stats are still local to the Todo component below (no shared Todo
  // service/API exists yet to read counts from at the dashboard level).
  todoStats = {
    open: 3,
    inProgress: 3,
    completed: 2
  };

  // ── Holidays form state ──────────────────────────────────────────────────
  newHolidayDate = '';
  newHolidayName = '';

  addHoliday(): void {
    this.holidayService.add(this.newHolidayDate, this.newHolidayName);
    this.newHolidayDate = '';
    this.newHolidayName = '';
  }

  // ── Team form state ──────────────────────────────────────────────────────
  newMemberName = '';
  newMemberEmail = '';
  newMemberTitle = '';
  showAddMemberForm = false;

  addTeamMember(): void {
    this.teamService.add(this.newMemberName, this.newMemberEmail, this.newMemberTitle);
    this.newMemberName = '';
    this.newMemberEmail = '';
    this.newMemberTitle = '';
    this.showAddMemberForm = false;
  }

  // ── Tags — real POST /case-management/tags, list feeds every tag picker app-wide ──
  newTagName = '';
  creatingTag = signal(false);
  tagCreateError = signal<string | null>(null);

  createTagFromDashboard(): void {
    const name = this.newTagName.trim();
    if (!name || this.creatingTag()) return;
    this.creatingTag.set(true);
    this.tagCreateError.set(null);
    this.tagsService.createTag(name).subscribe(res => {
      this.creatingTag.set(false);
      if (res?.data) {
        this.newTagName = '';
      } else {
        this.tagCreateError.set(this.tagsService.tagsError() ?? 'Failed to create tag');
      }
    });
  }

  private charts: Chart[] = [];
  private chartsInitialized = false;
  private viewReady = false;

  constructor(private router: Router) {
    // Re-render the Overview charts whenever real case data changes (initial
    // load, or after a save/refresh elsewhere) — not just once on first paint.
    effect(() => {
      this.casesService.cases(); // dependency
      if (this.viewReady && this.activeTab === 'Overview') {
        setTimeout(() => this.createAnalyticsCharts(true), 0);
      }
    });
  }

  ngOnInit(): void {
    this.casesService.loadConfirmedCases();
    this.draftService.load();
    this.tagsService.loadTags();
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    // Initialize charts if Overview tab is active on load
    if (this.activeTab === 'Overview') {
      setTimeout(() => {
        this.createAnalyticsCharts();
      }, 250);
    }
  }

  ngOnDestroy(): void {
    this.destroyCharts();
  }

  private destroyCharts(): void {
    this.charts.forEach(chart => {
      try {
        chart.destroy();
      } catch (e) {
        console.error('Error destroying chart:', e);
      }
    });
    this.charts = [];
    this.chartsInitialized = false;
  }

  // Tab navigation
  onTabChange(tab: string): void {
    this.activeTab = tab;

    // Initialize charts when switching to Overview tab
    if (tab === 'Overview' && !this.chartsInitialized) {
      setTimeout(() => {
        this.createAnalyticsCharts();
      }, 250);
    }
  }

  // Create all analytics charts
  private createAnalyticsCharts(force = false): void {
    if (this.chartsInitialized && !force) {
      return;
    }

    // Destroy any existing charts first
    this.destroyCharts();

    try {
      this.createCaseProgressChart();
      this.createTodoProgressChart();
      this.createCaseTrendChart();
      this.createTodoTrendChart();
      this.createPerformanceChart();
      this.createWorkloadChart();

      this.chartsInitialized = true;
    } catch (error) {
      console.error('Error initializing charts:', error);
    }
  }

  // Case Progress Donut Chart
  private createCaseProgressChart(): void {
    if (!this.caseProgressChart?.nativeElement) {
      console.warn('Case progress chart canvas not found');
      return;
    }

    const ctx = this.caseProgressChart.nativeElement.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'doughnut'> = {
      type: 'doughnut',
      data: {
        labels: ['Assigned', 'Working', 'Completed', 'Breached'],
        datasets: [{
          data: [this.caseStats.assigned, this.caseStats.working, this.caseStats.completed, this.caseStats.breached],
          backgroundColor: ['#F87171', '#EF4444', '#DC2626', '#991B1B'],
          borderWidth: 3,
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
              font: { size: 12, family: 'Inter, sans-serif'},
              usePointStyle: true,
              pointStyle: 'circle'
            }
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const label = context.label || '';
                const value = context.parsed;
                const total = (context.dataset.data as number[]).reduce((a, b) => a + b, 0);
                const percentage = ((value / total) * 100).toFixed(1);
                return `${label}: ${value} (${percentage}%)`;
              }
            }
          }
        }
      }
    };

    const chart = new Chart(ctx, config);
    this.charts.push(chart);
  }

  // TODO Progress Donut Chart
  private createTodoProgressChart(): void {
    if (!this.todoProgressChart?.nativeElement) {
      console.warn('TODO progress chart canvas not found');
      return;
    }

    const ctx = this.todoProgressChart.nativeElement.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'doughnut'> = {
      type: 'doughnut',
      data: {
        labels: ['Open', 'In Progress', 'Completed'],
        datasets: [{
          data: [this.todoStats.open, this.todoStats.inProgress, this.todoStats.completed],
          backgroundColor: ['#F87171', '#DC2626', '#991B1B'],
          borderWidth: 3,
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
              font: { size: 12, family: 'Inter, sans-serif'},
              usePointStyle: true,
              pointStyle: 'circle'
            }
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const label = context.label || '';
                const value = context.parsed;
                const total = (context.dataset.data as number[]).reduce((a, b) => a + b, 0);
                const percentage = ((value / total) * 100).toFixed(1);
                return `${label}: ${value} (${percentage}%)`;
              }
            }
          }
        }
      }
    };

    const chart = new Chart(ctx, config);
    this.charts.push(chart);
  }

  // Case Trend Line Chart — real data: cases received per day (last 7 days)
  private createCaseTrendChart(): void {
    if (!this.caseTrendChart?.nativeElement) return;

    const ctx = this.caseTrendChart.nativeElement.getContext('2d');
    if (!ctx) return;

    const { labels, received, completed } = this.buildCaseTrendSeries();

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Received',
            data: received,
            borderColor: '#EF4444',
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            tension: 0.4,
            fill: true,
            borderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6
          },
          {
            label: 'Completed',
            data: completed,
            borderColor: '#991B1B',
            backgroundColor: 'rgba(153, 27, 27, 0.1)',
            tension: 0.4,
            fill: true,
            borderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: {
              font: { size: 12, family: 'Inter, sans-serif' },
              usePointStyle: true,
              padding: 15
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              font: { size: 11 }
            },
            grid: {
              color: 'rgba(0, 0, 0, 0.05)'
            }
          },
          x: {
            ticks: {
              font: { size: 11 }
            },
            grid: {
              display: false
            }
          }
        }
      }
    };

    const chart = new Chart(ctx, config);
    this.charts.push(chart);
  }

  /** Buckets real case data (startDateRaw) into the last 7 days for the trend chart */
  private buildCaseTrendSeries(): { labels: string[]; received: number[]; completed: number[] } {
    const cases = this.casesService.cases();
    const days: { key: string; label: string }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({ key: d.toISOString().slice(0, 10), label: d.toLocaleDateString('en-GB', { weekday: 'short' }) });
    }

    const received = days.map(day =>
      cases.filter(c => (c.startDateRaw ?? '').slice(0, 10) === day.key).length
    );
    const completed = days.map(day =>
      cases.filter(c => (c.startDateRaw ?? '').slice(0, 10) === day.key && c.status === 'Completed').length
    );

    return { labels: days.map(d => d.label), received, completed };
  }

  // TODO Trend Line Chart
  private createTodoTrendChart(): void {
    if (!this.todoTrendChart?.nativeElement) return;

    const ctx = this.todoTrendChart.nativeElement.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: {
        labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        datasets: [
          {
            label: 'Created',
            data: [5, 8, 6, 10, 12, 9, 7],
            borderColor: '#F87171',
            backgroundColor: 'rgba(248, 113, 113, 0.1)',
            tension: 0.4,
            fill: true,
            borderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6
          },
          {
            label: 'Completed',
            data: [3, 5, 7, 8, 9, 6, 5],
            borderColor: '#991B1B',
            backgroundColor: 'rgba(153, 27, 27, 0.1)',
            tension: 0.4,
            fill: true,
            borderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: {
              font: { size: 12, family: 'Inter, sans-serif' },
              usePointStyle: true,
              padding: 15
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              font: { size: 11 }
            },
            grid: {
              color: 'rgba(0, 0, 0, 0.05)'
            }
          },
          x: {
            ticks: {
              font: { size: 11 }
            },
            grid: {
              display: false
            }
          }
        }
      }
    };

    const chart = new Chart(ctx, config);
    this.charts.push(chart);
  }

  // Performance Bar Chart
  private createPerformanceChart(): void {
    if (!this.performanceChart?.nativeElement) return;

    const ctx = this.performanceChart.nativeElement.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels: ['Week 1', 'Week 2', 'Week 3', 'Week 4'],
        datasets: [
          {
            label: 'Cases Resolved',
            data: [25, 32, 28, 35],
            backgroundColor: '#EF4444',
            borderRadius: 6
          },
          {
            label: 'TODOs Completed',
            data: [18, 22, 20, 26],
            backgroundColor: '#991B1B',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: {
              font: { size: 12, family: 'Inter, sans-serif' },
              usePointStyle: true,
              padding: 15
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: {
              font: { size: 11 }
            },
            grid: {
              color: 'rgba(0, 0, 0, 0.05)'
            }
          },
          x: {
            ticks: {
              font: { size: 11 }
            },
            grid: {
              display: false
            }
          }
        }
      }
    };

    const chart = new Chart(ctx, config);
    this.charts.push(chart);
  }

  // Workload Distribution Chart
  // NOTE: still mock — mapToWorkOrder() sends every case's assignedTo as a
  // placeholder "Unassigned" until the list endpoint returns real assignees
  // (see known gap in cases.service.ts). Wire this to real per-assignee counts
  // once that backend field ships; faking precision from a placeholder field
  // would be worse than an honest mock.
  private createWorkloadChart(): void {
    if (!this.workloadChart?.nativeElement) return;

    const ctx = this.workloadChart.nativeElement.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels: ['Abdullah', 'Dilawar', 'Noman', 'Momina', 'Basit'],
        datasets: [{
          label: 'Assigned Tasks',
          data: [8, 12, 6, 10, 5],
          backgroundColor: [
            '#F87171',
            '#EF4444',
            '#DC2626',
            '#B91C1C',
            '#991B1B'
          ],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: {
          legend: {
            display: false
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            ticks: {
              font: { size: 11 }
            },
            grid: {
              color: 'rgba(0, 0, 0, 0.05)'
            }
          },
          y: {
            ticks: {
              font: { size: 11 }
            },
            grid: {
              display: false
            }
          }
        }
      }
    };

    const chart = new Chart(ctx, config);
    this.charts.push(chart);
  }
}
