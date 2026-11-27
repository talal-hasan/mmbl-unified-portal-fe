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
import * as XLSX from 'xlsx';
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

  /** Chart.js draws on canvas, so it cannot consume CSS variables directly.
   * Reading these central branding tokens here keeps every infographic aligned
   * with the active tenant profile. */
  private chartColor(token: '--brand-analytics' | '--brand-analytics-dark' | '--brand-analytics-light'): string {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || '#0755A5';
  }

  private chartColors(count: number): string[] {
    const colors = [this.chartColor('--brand-analytics-light'), this.chartColor('--brand-analytics'), this.chartColor('--brand-analytics-dark')];
    return Array.from({ length: count }, (_, index) => colors[index % colors.length]);
  }

  private statusColor(status: 'completed' | 'breached' | 'warning' | 'ongoing' | 'neutral'): string {
    const colors = {
      completed: '#16A34A',
      breached: '#DC2626',
      warning: '#D97706',
      ongoing: '#2563EB',
      neutral: this.chartColor('--brand-analytics-light'),
    };
    return colors[status];
  }

  private chartFill(color: string): string {
    const value = color.replace('#', '');
    const expanded = value.length === 3 ? value.split('').map(char => char + char).join('') : value;
    const numeric = Number.parseInt(expanded, 16);
    return `rgba(${(numeric >> 16) & 255}, ${(numeric >> 8) & 255}, ${numeric & 255}, .14)`;
  }

  private applyChartTheme(): void {
    const dark = document.documentElement.classList.contains('dark');
    Chart.defaults.color = dark ? '#b8cbc5' : '#60706c';
    Chart.defaults.borderColor = dark ? 'rgba(184, 203, 197, .13)' : 'rgba(96, 112, 108, .13)';
  }

  @ViewChild('caseProgressChart') caseProgressChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('overviewKpiChart') overviewKpiChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('caseFlowChart') caseFlowChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('todoProgressChart') todoProgressChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('caseTrendChart') caseTrendChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('todoTrendChart') todoTrendChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('slaRiskChart') slaRiskChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('agingChart') agingChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('assignmentChart') assignmentChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('sourceChart') sourceChart?: ElementRef<HTMLCanvasElement>;
  // Kept while the former chart helpers remain available for future reuse.
  @ViewChild('performanceChart') performanceChart?: ElementRef<HTMLCanvasElement>;
  @ViewChild('workloadChart') workloadChart?: ElementRef<HTMLCanvasElement>;

  // Tabs — "Team" only shown to users with the view-users permission (dashboard
  // used to default straight into the Cases list; Overview is now the landing tab)
  // "Command center" — Team + Holidays live inline in the Overview tab now,
  // not as separate tabs. Team panel is still gated by the view-users permission.
  baseTabs = ['Overview', 'Cases', 'Breached'];
  activeTab = 'Overview';
  readonly flowPeriod = signal<'daily' | 'weekly'>('daily');

  get tabs(): string[] {
    return this.baseTabs;
  }

  setFlowPeriod(period: 'daily' | 'weekly'): void {
    if (this.flowPeriod() === period) return;
    this.flowPeriod.set(period);
    this.createAnalyticsCharts(true);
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
      completed: cases.filter(c => this.isCompletedCase(c)).length,
      breached:  cases.filter(c => c.status === 'Breached' || c.tatBreached).length,
    };
  }

  private isCompletedCase(caseItem: { status: string; caseStatus?: string }): boolean {
    return caseItem.status === 'Completed' || caseItem.caseStatus?.toUpperCase() === 'CLOSED';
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
      active: { icon: 'assignment', iconColor: '#0755A5', iconBg: '#E6F1FB', value: String(this.casesService.totalRecords()), label: 'Active Cases' },
      pending: { icon: 'inbox', iconColor: '#1769AA', iconBg: '#EAF3FB', value: String(this.pendingDrafts), label: 'Pending Assignments' },
      breached: { icon: 'gpp_maybe', iconColor: '#003A70', iconBg: '#DCEBFA', value: String(this.caseStats.breached), label: 'Breached Cases' },
      completion: {
        icon: 'done_all', iconColor: '#0755A5', iconBg: '#E6F1FB',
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
    return this.casesService.cases().filter(c => c.priority === 'High' && !this.isCompletedCase(c)).length;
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
      if (this.isCompletedCase(c)) return false;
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
  quickAction(action: 'new-case' | 'drafts' | 'reports' | 'breached' | 'ongoing' | 'cases'): void {
    switch (action) {
      case 'new-case': this.router.navigate(['/cms-cases/new']); break;
      case 'drafts':   this.router.navigate(['/draft-cases']); break;
      case 'reports':  this.router.navigate(['/reports']); break;
      case 'breached': this.router.navigate(['/cases'], { queryParams: { filter: 'breached' } }); break;
      case 'ongoing':  this.router.navigate(['/cases'], { queryParams: { filter: 'ongoing' } }); break;
      case 'cases':    this.router.navigate(['/cases']); break;
    }
  }

  exportAnalytics(): void {
    const summary = [
      { Metric: 'Active cases', Value: this.casesService.totalRecords() },
      { Metric: 'Pending assignments', Value: this.pendingDrafts },
      { Metric: 'Breached cases', Value: this.caseStats.breached },
      { Metric: 'Completed cases', Value: this.caseStats.completed },
      { Metric: 'Completion rate', Value: `${this.casesService.totalRecords() ? Math.round((this.caseStats.completed / this.casesService.totalRecords()) * 100) : 0}%` },
    ];
    const breakdown = [
      { Status: 'Assigned', Cases: this.caseStats.assigned },
      { Status: 'Working', Cases: this.caseStats.working },
      { Status: 'Completed', Cases: this.caseStats.completed },
      { Status: 'Breached', Cases: this.caseStats.breached },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summary), 'Dashboard summary');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(breakdown), 'Case status');
    XLSX.writeFile(workbook, `mcb-dashboard-analytics-${new Date().toISOString().slice(0, 10)}.xlsx`);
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
    this.applyChartTheme();

    try {
      this.createCaseProgressChart();
      this.createOverviewKpiChart();
      this.createCaseFlowChart();
      this.createTodoProgressChart();
      this.createCaseTrendChart();
      this.createTodoTrendChart();
      this.createSlaRiskChart();
      this.createAgingChart();
      this.createAssignmentHealthChart();
      this.createSourceChart();

      this.chartsInitialized = true;
    } catch (error) {
      console.error('Error initializing charts:', error);
    }
  }

  private createOverviewKpiChart(): void {
    const ctx = this.overviewKpiChart?.nativeElement.getContext('2d');
    if (!ctx) return;
    const values = [this.pendingDrafts, this.caseStats.working, this.caseStats.completed, this.caseStats.breached];
    // Keep the half-doughnut visible for an empty demo workspace without
    // misrepresenting the values in its hover details.
    const displayValues = values.some(value => value > 0) ? values : [1, 1, 1, 1];
    const chart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Pending', 'Ongoing', 'Completed', 'Breached'],
        datasets: [{
          data: displayValues,
          backgroundColor: [this.statusColor('warning'), this.statusColor('ongoing'), this.statusColor('completed'), this.statusColor('breached')],
          borderColor: 'rgba(255,255,255,.75)',
          borderWidth: 2,
          hoverOffset: 7,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        rotation: -90,
        circumference: 180,
        cutout: '72%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: true,
            callbacks: { label: context => `${context.label}: ${values[context.dataIndex]}` },
          },
        },
      },
    });
    this.charts.push(chart);
  }

  private createCaseFlowChart(): void {
    const ctx = this.caseFlowChart?.nativeElement.getContext('2d');
    if (!ctx) return;
    const daily = this.flowPeriod() === 'daily';
    const bucketCount = daily ? 7 : 8;
    const buckets = Array.from({ length: bucketCount }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (daily ? bucketCount - index - 1 : (bucketCount - index - 1) * 7));
      return { key: date.toISOString().slice(0, daily ? 10 : 7), label: date.toLocaleDateString('en-GB', daily ? { weekday: 'short' } : { day: 'numeric', month: 'short' }) };
    });
    const cases = this.casesService.cases();
    const keyFor = (value: string | undefined) => value ? value.slice(0, daily ? 10 : 7) : '';
    const arrived = buckets.map(bucket => cases.filter(item => keyFor(item.startDateRaw) === bucket.key).length);
    const completed = buckets.map(bucket => cases.filter(item => keyFor(item.startDateRaw) === bucket.key && this.isCompletedCase(item)).length);
    const ongoing = buckets.map((_, index) => Math.max(0, this.caseStats.working - (bucketCount - index - 1)));
    const colors = this.chartColors(3);
    const chart = new Chart(ctx, {
      type: 'line',
      data: { labels: buckets.map(bucket => bucket.label), datasets: [
        { label: 'Arrived', data: arrived, borderColor: colors[0], backgroundColor: this.chartFill(colors[0]), tension: .35, fill: true, borderWidth: 2, pointRadius: 3 },
        { label: 'Ongoing', data: ongoing, borderColor: this.statusColor('ongoing'), backgroundColor: 'transparent', tension: .35, borderWidth: 2, pointRadius: 3 },
        { label: 'Completed', data: completed, borderColor: this.statusColor('completed'), backgroundColor: 'transparent', tension: .35, borderWidth: 2, pointRadius: 3 },
      ] },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { enabled: true } }, scales: { y: { beginAtZero: true, grid: { color: 'rgba(128,128,128,.15)' }, ticks: { precision: 0 } }, x: { grid: { display: false } } } },
    });
    this.charts.push(chart);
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
          backgroundColor: this.chartColors(4),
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
          backgroundColor: this.chartColors(3),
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
            borderColor: this.chartColor('--brand-analytics'),
            backgroundColor: this.chartFill(this.chartColor('--brand-analytics')),
            tension: 0.4,
            fill: true,
            borderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6
          },
          {
            label: 'Completed',
            data: completed,
            borderColor: this.statusColor('completed'),
            backgroundColor: this.chartFill(this.statusColor('completed')),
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
      cases.filter(c => (c.startDateRaw ?? '').slice(0, 10) === day.key && this.isCompletedCase(c)).length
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
            borderColor: this.chartColor('--brand-analytics-light'),
            backgroundColor: this.chartFill(this.chartColor('--brand-analytics-light')),
            tension: 0.4,
            fill: true,
            borderWidth: 2,
            pointRadius: 4,
            pointHoverRadius: 6
          },
          {
            label: 'Completed',
            data: [3, 5, 7, 8, 9, 6, 5],
            borderColor: this.statusColor('completed'),
            backgroundColor: this.chartFill(this.statusColor('completed')),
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
            backgroundColor: this.chartColor('--brand-analytics'),
            borderRadius: 6
          },
          {
            label: 'TODOs Completed',
            data: [18, 22, 20, 26],
            backgroundColor: this.chartColor('--brand-analytics-dark'),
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
          backgroundColor: this.chartColors(5),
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

  private createSlaRiskChart(): void {
    const ctx = this.slaRiskChart?.nativeElement.getContext('2d');
    if (!ctx) return;
    const open = this.casesService.cases().filter(item => !this.isCompletedCase(item));
    const breached = open.filter(item => item.tatBreached || item.status === 'Breached').length;
    const highPriority = open.filter(item => item.priority === 'High' && !(item.tatBreached || item.status === 'Breached')).length;
    const onTrack = Math.max(0, open.length - breached - highPriority);
    const chart = new Chart(ctx, {
      type: 'bar',
      data: { labels: ['Breached', 'High priority', 'On track'], datasets: [{ data: [breached, highPriority, onTrack], backgroundColor: [this.statusColor('breached'), this.statusColor('warning'), this.statusColor('completed')], borderRadius: 7, maxBarThickness: 46 }] },
      options: this.standardBarOptions('Cases'),
    });
    this.charts.push(chart);
  }

  private createAgingChart(): void {
    const ctx = this.agingChart?.nativeElement.getContext('2d');
    if (!ctx) return;
    const now = Date.now();
    const values = [0, 0, 0, 0];
    this.casesService.cases().filter(item => !this.isCompletedCase(item)).forEach(item => {
      const age = item.startDateRaw ? (now - new Date(item.startDateRaw).getTime()) / 86400000 : 0;
      const index = age <= 0 ? 0 : age <= 2 ? 1 : age <= 7 ? 2 : 3;
      values[index]++;
    });
    const chart = new Chart(ctx, {
      type: 'bar',
      data: { labels: ['Today', '1–2 days', '3–7 days', '8+ days'], datasets: [{ label: 'Open cases', data: values, backgroundColor: this.chartColors(4), borderRadius: 7, maxBarThickness: 42 }] },
      options: this.standardBarOptions('Open cases'),
    });
    this.charts.push(chart);
  }

  private createAssignmentHealthChart(): void {
    const ctx = this.assignmentChart?.nativeElement.getContext('2d');
    if (!ctx) return;
    const active = this.casesService.cases().filter(item => !this.isCompletedCase(item));
    const unassigned = active.filter(item => !item.assignedTo?.name || item.assignedTo.name === 'Unassigned').length;
    const chart = new Chart(ctx, {
      type: 'doughnut',
      data: { labels: ['Assigned', 'Unassigned'], datasets: [{ data: [Math.max(0, active.length - unassigned), unassigned], backgroundColor: [this.statusColor('completed'), this.statusColor('warning')], borderWidth: 0, hoverOffset: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '67%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 7, padding: 14 } }, tooltip: { enabled: true } } },
    });
    this.charts.push(chart);
  }

  private createSourceChart(): void {
    const ctx = this.sourceChart?.nativeElement.getContext('2d');
    if (!ctx) return;
    const labels = ['Email', 'Manual', 'CMS', 'ServiceNow'];
    const values = labels.map(source => this.casesService.cases().filter(item => item.source === source).length);
    const chart = new Chart(ctx, {
      type: 'bar',
      data: { labels, datasets: [{ label: 'Cases received', data: values, backgroundColor: this.chartColors(4), borderRadius: 7, maxBarThickness: 42 }] },
      options: this.standardBarOptions('Cases'),
    });
    this.charts.push(chart);
  }

  private standardBarOptions(label: string): ChartConfiguration<'bar'>['options'] {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { enabled: true, callbacks: { label: context => `${label}: ${context.parsed.y}` } } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: 'rgba(118, 140, 160, .14)' } }, x: { grid: { display: false } } },
    };
  }
}
