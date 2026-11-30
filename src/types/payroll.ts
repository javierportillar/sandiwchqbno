export type BranchName = 'Unicentro' | 'Único' | 'Avenida';

export type ShiftKind = 'partido' | 'normal' | 'doblado' | 'descanso';
export type ScheduledShiftKind = Exclude<ShiftKind, 'descanso'>;

export type DayScope =
  | 'all'
  | 'mon-sat'
  | 'sun'
  | 'sun-thu'
  | 'fri-sat';

export type EmployeeRole = 'sala' | 'domicilio';

export interface ShiftTemplate {
  id: string;
  kind: ShiftKind;
  label: string;
  startTime: string;
  endTime: string;
  secondStart?: string;
  secondEnd?: string;
  breakMinutes: number;
  dayScope: DayScope;
  role?: EmployeeRole;
}

export interface Company {
  id: string;
  name: string;
}

export interface Branch {
  id: string;
  companyId: string;
  name: BranchName;
  defaultStartTime: string;
  defaultEndTime: string;
  timezone: 'America/Bogota';
  shiftTemplates: ShiftTemplate[];
}

export interface Employee {
  id: string;
  companyId: string;
  branchId: string;
  fullName: string;
  documentId?: string;
  baseMonthlySalary: number;
  active: boolean;
  role?: EmployeeRole;
  habitualShiftKind?: ScheduledShiftKind;
  pin?: string;
}

export interface PayPeriod {
  id: string;
  companyId: string;
  startDate: string;
  endDate: string;
  label: string;
}

export interface Shift {
  id: string;
  employeeId: string;
  payPeriodId: string;
  date: string;
  startTime?: string;
  endTime?: string;
  breakMinutes: number;
  notes?: string;
  overrideBranchId?: string;
  restDay?: boolean;
  templateId?: string;
  templateOriginIds?: string[];
  secondStart?: string;
  secondEnd?: string;
}

export interface ComputedDayBreakdown {
  shiftId: string;
  ordHours: number;
  rnHours: number;
  hedHours: number;
  henHours: number;
  dom08Hours: number;
  dom18Hours: number;
  rnDomHours: number;
  hedDomHours: number;
  henDomHours: number;
  workdayRateReference: string | null;
  rawSegmentsJSON: string;
}

export interface PayrollSettings {
  nocturnalStart: string;
  nocturnalEnd: string;
  dailyOrdinaryHours: number;
  weeklyOrdinaryHours: number;
  monthlyHoursBase: number;
  smlmv?: number;
  transportAllowance?: number;
  multipliers: {
    RN: number;
    HED: number;
    HEN: number;
    DOM_DIURNO: number;
    DOM_NOCT: number;
    RN_DOM: number;
    HED_DOM: number;
    HEN_DOM: number;
  };
  adminPin?: string;
}

export interface HourTotals {
  ORD: number;
  RN: number;
  HED: number;
  HEN: number;
  DOM08: number;
  DOM18: number;
  RN_DOM: number;
  HED_DOM: number;
  HEN_DOM: number;
}

export interface EmployeePeriodSummary {
  employeeId: string;
  employeeName: string;
  branchName: string;
  baseMonthlySalary: number;
  vrHoraBase: number;
  adjustment: number;
  totals: HourTotals;
  subtotals: Record<keyof HourTotals, number>;
  totalExtras: number;
  finalTotal: number;
}

export interface CalculationResult {
  dayBreakdowns: Array<{
    employeeId: string;
    employeeName: string;
    date: string;
    shift: Shift;
    breakdown: ComputedDayBreakdown;
  }>;
  summaries: EmployeePeriodSummary[];
}

export type AppTab =
  | 'dashboard'
  | 'empleados'
  | 'horarios'
  | 'calculo'
  | 'configuracion';

export type AppViewMode = 'admin' | 'employee' | 'login';

export interface EmployeeAuthSession {
  employeeId: string;
  authenticatedAt: string;
}
