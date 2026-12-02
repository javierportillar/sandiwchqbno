import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AppTab,
  AppViewMode,
  Branch,
  CalculationResult,
  Employee,
  EmployeeRole,
  HourTotals,
  PayPeriod,
  PayrollSettings,
  ScheduledShiftKind,
  Shift,
  ShiftKind,
  ShiftTemplate
} from './types/payroll';
import {
  defaultSettings,
  seededBranches,
  seededCompany,
  seededEmployees,
  seededPayPeriods,
  seededShifts
} from './data/seed';
import { checkSnapshot, fixed2, getStorageLockManager, loadState, pesos, saveState, STORAGE_KEYS as KEY, uid, withStorageLock } from './lib/storage';
import { LocalBackup, LocalRestoreRecovery } from './components/LocalBackup';
import { readRestoreJournal, RESTORE_JOURNAL_KEY } from './lib/localBackup';
import type { RestoreJournalRead, RestoreResult } from './lib/localBackup';
import { ShiftEditor } from './components/ShiftEditor';
import { WeekNavigator } from './components/WeekNavigator';
import { WeekSchedule } from './components/WeekSchedule';
import { WeeklyScheduleSummary } from './components/WeeklyScheduleSummary';
import { PeriodCalendar } from './components/PeriodCalendar';
import type { EmployeeWeekActions } from './components/EmployeeWeekCard';
import { duplicateShiftGroups, endsBeyondPeriodEnd, isEmptyShift, needsShiftReview, normalTemplateForEmployee, templateFields } from './lib/shiftSafety';
import type { StorageReadError, StorageSnapshot } from './lib/storage';
import { aggregateDailyAndPeriod, calculateShiftTotals } from './lib/calculation';
import { validatePayPeriodRange, validatePayrollPeriodIntegrity } from './lib/periodIntegrity';
import type { PeriodIntegrityIssue } from './lib/periodIntegrity';
import { exportPayrollExcel } from './lib/exportExcel';
import { resolveTemplateForDate, listTemplatesForDate } from './lib/templates';
import { canRestoreAssignment, restoreAssignmentInList } from './lib/brushSession';
import type { SessionAssignment } from './lib/brushSession';
import {
  addDaysToDate,
  buildEmployeeWeekSchedule,
  buildScheduleCellKey as buildShiftKey,
  getInitialScheduleWeekStart,
  getMissingQuincenasForDates,
  getMondayWeekStart,
  getScheduleWeekDates,
  isCivilDate
} from './lib/scheduleWeek';
import type { EmployeeWeekDay } from './lib/scheduleWeek';
import { buildWeeklyLoadPlan, isProtectedWeeklyLoadSkip, weeklyLoadPlansMatch, type WeeklyLoadPlan } from './lib/weeklyBulkLoad';
import { getCurrentCalendarMonth } from './lib/periodCalendar';
import { EmployeePortal } from './components/employee/EmployeePortal';
import { EmployeeLogin } from './components/employee/EmployeeLogin';
import {
  getStoredEmployeeSession,
  setStoredEmployeeSession,
  verifyAdminPin
} from './lib/employeeAuth';
import {
  Building2,
  UserCheck,
  Lock,
  Users,
  Calendar,
  Clock,
  DollarSign,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Eye,
  EyeOff
} from 'lucide-react';

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'empleados', label: 'Empleados' },
  { id: 'horarios', label: 'Horarios' },
  { id: 'calculo', label: 'Cálculo' },
  { id: 'configuracion', label: 'Configuración' }
];

const HOURS_COLUMNS: Array<keyof HourTotals> = [
  'ORD',
  'RN',
  'HED',
  'HEN',
  'DOM08',
  'DOM18',
  'RN_DOM',
  'HED_DOM',
  'HEN_DOM'
];

const LABEL_BY_KEY: Record<keyof HourTotals, string> = {
  ORD: 'ORD',
  RN: 'RN',
  HED: 'HED',
  HEN: 'HEN',
  DOM08: 'DOMIN. DIURNO',
  DOM18: 'DOMIN. NOCTURNO',
  RN_DOM: 'RN DOMIN',
  HED_DOM: 'HED DOMIN',
  HEN_DOM: 'HEN DOMIN'
};

const MULTIPLIER_DESCRIPTIONS: Record<string, string> = {
  RN: 'Recargo nocturno ordinario (+35%)',
  HED: 'Hora extra diurna (+25%)',
  HEN: 'Hora extra nocturna (+75%)',
  DOM_DIURNO: 'Dominical/Festivo diurno (+80%)',
  DOM_NOCT: 'Dominical/Festivo nocturno (+180%)',
  RN_DOM: 'Recargo nocturno dominical (+115%)',
  HED_DOM: 'Extra diurna dominical (+205%)',
  HEN_DOM: 'Extra nocturna dominical (+255%)'
};

const toISO = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const enumerateDates = (startISO: string, endISO: string): string[] => {
  const start = new Date(`${startISO}T12:00:00`);
  const end = new Date(`${endISO}T12:00:00`);
  const result: string[] = [];
  const cursor = new Date(start);

  while (cursor <= end) {
    result.push(toISO(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }

  return result;
};

const dayLabel = (dateISO: string) => {
  const date = new Date(`${dateISO}T12:00:00`);
  return new Intl.DateTimeFormat('es-CO', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit'
  }).format(date);
};

const formatScheduledMinutes = (minutes: number) =>
  `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;

const buildPeriodLabel = (startDate: string, endDate: string) => `${startDate} a ${endDate}`;

const branchClassSuffix = (branchId: string): 'avenida' | 'unicentro' | 'unico' | 'unknown' => {
  if (branchId === 'branch-avenida') return 'avenida';
  if (branchId === 'branch-unicentro') return 'unicentro';
  if (branchId === 'branch-unico') return 'unico';
  return 'unknown';
};

type CellShiftKind = ShiftKind | 'custom';
type BrushKind = ShiftKind | null;

const shiftKindLabel = (kind: CellShiftKind) => {
  if (kind === 'partido') return 'Part';
  if (kind === 'normal') return 'Norm';
  if (kind === 'doblado') return 'Dobl';
  if (kind === 'descanso') return 'Desc';
  return 'Pers';
};

const fullShiftKindLabel = (kind: ShiftKind) => {
  if (kind === 'partido') return 'Partido';
  if (kind === 'normal') return 'Normal';
  if (kind === 'doblado') return 'Doblado';
  return 'Descanso';
};

const getAssignedShiftKind = (shift: Shift | undefined, branch: Branch | undefined): CellShiftKind | undefined => {
  if (!shift) return undefined;
  if (shift.restDay) return 'descanso';
  if (shift.templateId && branch) {
    return branch.shiftTemplates.find((template) => template.id === shift.templateId)?.kind;
  }
  if (shift.startTime || shift.endTime || shift.secondStart || shift.secondEnd) {
    return 'custom';
  }
  return undefined;
};

const getEffectiveBranchId = (employee: Employee, shift: Shift | undefined): string =>
  shift?.overrideBranchId ?? employee.branchId;

const formatShiftRange = (shift: Shift | undefined) => {
  if (!shift) return 'Sin turno asignado';
  if (shift.restDay) return 'Descanso';
  const firstRange = `${shift.startTime ?? '-'}–${shift.endTime ?? '-'}`;
  if (shift.secondStart || shift.secondEnd) {
    return `${firstRange} · ${shift.secondStart ?? '-'}–${shift.secondEnd ?? '-'}`;
  }
  return firstRange;
};

type StoredData = {
  branches: Branch[];
  employees: Employee[];
  periods: PayPeriod[];
  shifts: Shift[];
  settings: PayrollSettings;
  adjustments: Record<string, Record<string, number>>;
};

type GateError = StorageReadError | 'changed' | 'write-failed' | 'lock-failed' | 'restore-failed';
type InitialData = { ok: true; data: StoredData; snapshot: StorageSnapshot } | { ok: false; error: Exclude<GateError, 'write-failed'> };

const readInitialData = (): InitialData => {
  const branches = loadState(KEY.branches, seededBranches);
  if (!branches.ok) return branches;
  const employees = loadState(KEY.employees, seededEmployees);
  if (!employees.ok) return employees;
  const periods = loadState(KEY.periods, seededPayPeriods);
  if (!periods.ok) return periods;
  const shifts = loadState(KEY.shifts, seededShifts);
  if (!shifts.ok) return shifts;
  const settings = loadState(KEY.settings, defaultSettings);
  if (!settings.ok) return settings;
  const adjustments = loadState<Record<string, Record<string, number>>>(KEY.adjustments, {});
  if (!adjustments.ok) return adjustments;
  return { ok: true, data: {
    branches: branches.value, employees: employees.value, periods: periods.value,
    shifts: shifts.value, settings: settings.value, adjustments: adjustments.value
  }, snapshot: {
    [KEY.branches]: branches.raw, [KEY.employees]: employees.raw,
    [KEY.periods]: periods.raw, [KEY.shifts]: shifts.raw,
    [KEY.settings]: settings.raw, [KEY.adjustments]: adjustments.raw
  } };
};

function App() {
  const [initial, setInitial] = useState<InitialData | null>(null);
  const [runtimeError, setRuntimeError] = useState<GateError | null>(null);
  const [recovery, setRecovery] = useState<Exclude<RestoreJournalRead, { kind: 'none' }> | null>(null);
  const blocked = useRef(true);
  const readFailure = useRef<Extract<InitialData, { ok: false }> | null>(null);
  const recoveryFailure = useRef<Exclude<RestoreJournalRead, { kind: 'none' }> | null>(null);
  const firstSnapshot = useRef<StorageSnapshot | null>(null);
  const expected = useRef<StorageSnapshot | null>(null);

  useEffect(() => {
    let active = true;
    const onStorage = (event: StorageEvent) => {
      if (event.key === RESTORE_JOURNAL_KEY) {
        blocked.current = true;
        expected.current = null;
        const journal = readRestoreJournal();
        if (journal.kind === 'none') setRuntimeError('restore-failed');
        else setRecovery(journal);
        return;
      }
      if (event.key !== null && !Object.values(KEY).includes(event.key)) return;
      try {
        if (event.storageArea && event.storageArea !== localStorage) return;
      } catch {
        readFailure.current ??= { ok: false, error: 'unavailable' };
        blocked.current = true;
        setRuntimeError('unavailable');
        return;
      }
      // Another context changed one of our keys (or cleared the storage area).
      readFailure.current ??= { ok: false, error: 'changed' };
      blocked.current = true;
      setRuntimeError('changed');
    };
    window.addEventListener('storage', onStorage);
    const journal = readRestoreJournal();
    if (journal.kind !== 'none') recoveryFailure.current ??= journal;
    if (recoveryFailure.current) {
      queueMicrotask(() => {
        if (!active) return;
        blocked.current = true;
        setRecovery(recoveryFailure.current);
      });
      return () => { active = false; window.removeEventListener('storage', onStorage); };
    }
    const result = readInitialData();
    if (!result.ok) {
      readFailure.current ??= result;
    } else if (firstSnapshot.current) {
      if (Object.keys(result.snapshot).some((key) => result.snapshot[key] !== firstSnapshot.current![key])) {
        readFailure.current ??= { ok: false, error: 'changed' };
      }
    } else {
      firstSnapshot.current = result.snapshot;
    }

    // StrictMode re-runs mount effects synchronously; retain failures from both.
    queueMicrotask(() => {
      if (!active) return;
      let settled: InitialData = readFailure.current ?? result;
      const release = () => {
        if (settled.ok) {
          const error = checkSnapshot(settled.snapshot);
          if (error) settled = { ok: false, error };
        }
        if (settled.ok) {
          expected.current = settled.snapshot;
          blocked.current = false;
        }
        setInitial(settled);
      };
      const locks = getStorageLockManager();
      if (settled.ok && locks) {
        void withStorageLock(release, locks).catch(() => {
          if (!active) return;
          blocked.current = true;
          setInitial({ ok: false, error: 'lock-failed' });
        });
      } else {
        release();
      }
    });
    return () => { active = false; window.removeEventListener('storage', onStorage); };
  }, []);

  // Recheck when the content commits, before the browser can paint it.
  useLayoutEffect(() => {
    if (!initial?.ok || blocked.current || !expected.current) return;
    const error = checkSnapshot(expected.current);
    if (error) {
      blocked.current = true;
      setRuntimeError(error);
    }
  }, [initial]);

  const persist = useCallback((key: string, value: unknown) => {
    if (blocked.current || !expected.current) return;
    const commit = () => {
      if (blocked.current || !expected.current) return;
      const journal = readRestoreJournal();
      if (journal.kind !== 'none') {
        blocked.current = true;
        expected.current = null;
        setRecovery(journal);
        return;
      }
      const error = checkSnapshot(expected.current);
      if (error) {
        blocked.current = true;
        setRuntimeError(error);
        return;
      }
      const result = saveState(key, value);
      if (!result.ok) {
        blocked.current = true;
        setRuntimeError('write-failed');
        return;
      }
      expected.current[key] = result.raw;
    };
    const locks = getStorageLockManager();
    if (locks) {
      void withStorageLock(commit, locks).catch(() => {
        blocked.current = true;
        setRuntimeError('lock-failed');
      });
    } else {
      blocked.current = true;
      setRuntimeError('lock-failed');
    }
  }, []);

  const handleRestoreStarted = useCallback(() => {
    blocked.current = true;
  }, []);
  const handleRestoreProblem = useCallback((reason: Extract<RestoreResult, { ok: false }>['reason']) => {
    blocked.current = true;
    if (reason === 'snapshot-changed') {
      setRuntimeError('changed');
      return;
    }
    const journal = readRestoreJournal();
    if (journal.kind !== 'none') {
      setRecovery(journal);
      return;
    }
    setRuntimeError('restore-failed');
  }, []);
  const handleRestoreComplete = useCallback(() => {
    blocked.current = true;
    const journal = readRestoreJournal();
    if (journal.kind === 'valid' && journal.journal.status === 'applied') {
      setRecovery(journal);
      window.location.reload();
      return;
    }
    setRecovery(journal.kind === 'none' ? { kind: 'malformed' } : journal);
  }, []);
  const handleRecoveryResolved = useCallback(() => {
    blocked.current = true;
    expected.current = null;
    setRecovery(null);
    setRuntimeError('restore-failed');
    window.location.reload();
  }, []);
  const backupCallbacks = {
    onRestoreStarted: handleRestoreStarted,
    onRestoreProblem: handleRestoreProblem,
    onRestoreComplete: handleRestoreComplete
  };

  const readError = initial && !initial.ok ? initial.error : null;
  const error = readError ?? runtimeError;
  return (
    <>
      {recovery && <LocalRestoreRecovery initial={recovery} onResolved={handleRecoveryResolved} />}
      {!recovery && !initial && <main className="app-shell"><p role="status">Comprobando almacenamiento local…</p></main>}
      {!recovery && error && (
        <main className="app-shell">
          <section className="panel storage-error" role="alert">
            <h1>No se puede usar el almacenamiento local</h1>
            {error === 'invalid-json' && <p>Hay datos locales que no se pueden interpretar.</p>}
            {error === 'invalid-shape' && <p>Hay datos locales con un formato inesperado.</p>}
            {error === 'unavailable' && <p>El navegador impidió leer el almacenamiento local.</p>}
            {error === 'changed' && <p>Los datos locales cambiaron fuera de esta sesión. Se detuvo la edición para evitar sobrescribirlos.</p>}
            {error === 'write-failed' && <p>El navegador impidió guardar los cambios. No se puede asegurar que se hayan guardado todos.</p>}
            {error === 'lock-failed' && <p>No se pudo adquirir el bloqueo exclusivo para validar o guardar. La edición se detuvo.</p>}
            {error === 'restore-failed' && <p>La restauración no se pudo confirmar. La edición permanece bloqueada; revisá el registro de recuperación antes de continuar.</p>}
            <p>La edición y las escrituras automáticas están bloqueadas. No borres los datos del navegador; contacta a soporte para revisar la situación.</p>
            {runtimeError && <p>No recargues ni cierres esta página: podría haber cambios que solo están en memoria.</p>}
          </section>
          <section className="panel"><LocalBackup {...backupCallbacks} /></section>
        </main>
      )}
      {initial?.ok && <div hidden={!!runtimeError || !!recovery}><AppContent initial={initial.data} persist={persist} backupCallbacks={backupCallbacks} /></div>}
    </>
  );
}

function usePersistOnChange(key: string, value: unknown, persist: (key: string, value: unknown) => void) {
  const previous = useRef(value);
  useEffect(() => {
    if (Object.is(previous.current, value)) return;
    previous.current = value;
    persist(key, value);
  }, [key, value, persist]);
}

function AppContent({ initial, persist, backupCallbacks }: {
  initial: StoredData;
  persist: (key: string, value: unknown) => void;
  backupCallbacks: {
    onRestoreStarted: () => void;
    onRestoreProblem: (reason: Extract<RestoreResult, { ok: false }>['reason']) => void;
    onRestoreComplete: () => void;
  };
}) {
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [viewMode, setViewMode] = useState<AppViewMode>('admin');
  const [currentEmployeeId, setCurrentEmployeeId] = useState<string | null>(() => {
    const session = getStoredEmployeeSession();
    return session?.employeeId ?? null;
  });
  const [adminPinModalOpen, setAdminPinModalOpen] = useState(false);
  const [adminPinInput, setAdminPinInput] = useState('');
  const [adminPinError, setAdminPinError] = useState<string | null>(null);

  const [branches] = useState(initial.branches);
  const [employees, setEmployees] = useState(initial.employees);
  const [periods, setPeriods] = useState(initial.periods);
  const [shifts, setShifts] = useState(initial.shifts);
  const [settings, setSettings] = useState(initial.settings);
  const [adjustmentsByPeriod, setAdjustmentsByPeriod] = useState(initial.adjustments);

  const [selectedPeriodId, setSelectedPeriodId] = useState(periods[0]?.id ?? '');
  const [showPeriodManager, setShowPeriodManager] = useState(false);
  const [employeeFormError, setEmployeeFormError] = useState<string | null>(null);
  const [showPins, setShowPins] = useState<Record<string, boolean>>({});
  const [scheduleView, setScheduleView] = useState<'week' | 'quincena'>('week');
  const [weekStartDate, setWeekStartDate] = useState(() => getInitialScheduleWeekStart(periods, shifts));
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [calculation, setCalculation] = useState<{ result: CalculationResult; periodId: string; shifts: Shift[]; employees: Employee[]; settings: PayrollSettings; adjustments: typeof adjustmentsByPeriod } | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState('');

  const [newEmployee, setNewEmployee] = useState({
    fullName: '',
    documentId: '',
    branchId: branches[0]?.id ?? '',
    baseMonthlySalary: 1600000,
    role: '' as string,
    habitualShiftKind: '' as ScheduledShiftKind | '',
    pin: ''
  });

  const [periodCreationError, setPeriodCreationError] = useState('');

  const [customizingCells, setCustomizingCells] = useState<Record<string, boolean>>({});
  const [pendingBranches, setPendingBranches] = useState<Record<string, string>>({});
  const [collapsedBranches, setCollapsedBranches] = useState<Set<string>>(() => new Set());
  const [collapsedEmployees, setCollapsedEmployees] = useState<Set<string>>(() => new Set());
  const toggleEmployeeCollapsed = (employeeId: string) =>
    setCollapsedEmployees((prev) => {
      const next = new Set(prev);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  const setEmployeesCollapsed = (employeeIds: string[], collapse: boolean) =>
    setCollapsedEmployees((prev) => {
      const next = new Set(prev);
      for (const id of employeeIds) {
        if (collapse) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const [openCell, setOpenCell] = useState<string | null>(null);
  const [activeBrush, setActiveBrush] = useState<BrushKind>(null);
  const [sessionAssignments, setSessionAssignments] = useState<SessionAssignment[]>([]);

  useEffect(() => {
    // Si el almacenamiento local tenía exactamente la semilla anterior de 3 empleados iniciales, incorporar los 3 por sede
    const isLegacyInitialSeed =
      employees.length === 3 &&
      employees.some((e) => e.id === 'emp-1') &&
      employees.some((e) => e.id === 'emp-2') &&
      employees.some((e) => e.id === 'emp-3') &&
      !employees.some((e) => e.id === 'emp-4');

    if (isLegacyInitialSeed) {
      setEmployees(seededEmployees);
      const existingShiftIds = new Set(shifts.map((s) => s.id));
      const missingShifts = seededShifts.filter((s) => !existingShiftIds.has(s.id));
      if (missingShifts.length > 0) {
        setShifts((prev) => [...prev, ...missingShifts]);
      }
    }

    // Si el almacenamiento local tenía sólo el período inicial legacy de Ene 1-15, incorporar los períodos de semilla actualizados
    const isLegacyInitialPeriods =
      periods.length === 1 && periods[0].id === 'period-2026-01-1';
    if (isLegacyInitialPeriods) {
      setPeriods(seededPayPeriods);
      const existingShiftIds = new Set(shifts.map((s) => s.id));
      const missingShifts = seededShifts.filter((s) => !existingShiftIds.has(s.id));
      if (missingShifts.length > 0) {
        setShifts((prev) => [...prev, ...missingShifts]);
      }
    }
  }, []);

  usePersistOnChange(KEY.employees, employees, persist);
  usePersistOnChange(KEY.periods, periods, persist);
  usePersistOnChange(KEY.shifts, shifts, persist);
  usePersistOnChange(KEY.settings, settings, persist);
  usePersistOnChange(KEY.adjustments, adjustmentsByPeriod, persist);

  const selectedPeriod = useMemo(
    () => periods.find((period) => period.id === selectedPeriodId) ?? periods[0],
    [periods, selectedPeriodId]
  );

  const selectedWeek = useMemo(() => ({
    startDate: weekStartDate,
    endDateExclusive: addDaysToDate(weekStartDate, 7)
  }), [weekStartDate]);

  const allEmployeeWeekSchedules = useMemo(() => employees.map((employee) =>
    buildEmployeeWeekSchedule({ employee, week: selectedWeek, periods, shifts, branches })
  ), [employees, selectedWeek, periods, shifts, branches]);

  const weekSchedules = useMemo(() => allEmployeeWeekSchedules.filter((schedule) => {
    const hasScheduleData = schedule.days.some((day) => day.shiftIds.length > 0) ||
      schedule.issues.some((item) => Boolean(item.shiftIds?.length));
    const visibleByStatus = schedule.employee.active || hasScheduleData;
    const visibleByBranch = branchFilter === 'all' || schedule.employee.branchId === branchFilter;
    return visibleByStatus && visibleByBranch;
  }), [allEmployeeWeekSchedules, branchFilter]);

  const periodDates = useMemo(() => {
    if (!selectedPeriod) {
      return [];
    }
    return enumerateDates(selectedPeriod.startDate, selectedPeriod.endDate);
  }, [selectedPeriod]);

  const filteredEmployees = useMemo(() => {
    if (branchFilter === 'all') {
      return employees.filter((employee) => employee.active);
    }
    return employees.filter((employee) => employee.active && employee.branchId === branchFilter);
  }, [employees, branchFilter]);

  const branchesMap = useMemo(() => new Map(branches.map((branch) => [branch.id, branch])), [branches]);
  const endsBeyondSelectedPeriod = (shift: Shift): boolean =>
    Boolean(selectedPeriod && endsBeyondPeriodEnd(shift, selectedPeriod.endDate));
  const isShiftReviewNeeded = (shift: Shift): boolean => {
    if (!periodDates.includes(shift.date)) return true;
    const employee = employees.find((item) => item.id === shift.employeeId);
    const branch = branchesMap.get(shift.overrideBranchId ?? employee?.branchId ?? '');
    if (!employee || !branch) return true;
    const template = branch.shiftTemplates.find((item) => item.id === shift.templateId);
    if (shift.templateId && !template && shift.templateId !== 'partido') return true;
    return needsShiftReview(shift, template?.kind) || endsBeyondSelectedPeriod(shift);
  };

  const employeesByBranch = useMemo(() => {
    const map = new Map<string, Employee[]>();
    for (const branch of branches) {
      map.set(branch.id, []);
    }
    const reviewEmployees = new Set(shifts.filter((shift) => shift.payPeriodId === selectedPeriod?.id && isShiftReviewNeeded(shift)).map((shift) => shift.employeeId));
    const visible = employees.filter((employee) =>
      (employee.active || reviewEmployees.has(employee.id)) &&
      (branchFilter === 'all' || employee.branchId === branchFilter)
    );
    for (const employee of visible) {
      const list = map.get(employee.branchId);
      if (list) {
        list.push(employee);
      }
    }
    return map;
  }, [branches, employees, branchFilter, shifts, selectedPeriod]);

  const shiftsByKey = useMemo(() => {
    const map = new Map<string, Shift>();
    for (const shift of shifts) {
      map.set(buildShiftKey(shift.employeeId, shift.payPeriodId, shift.date), shift);
    }
    return map;
  }, [shifts]);

  const periodShifts = useMemo(() => {
    if (!selectedPeriod) return [];
    return shifts.filter((s) => s.payPeriodId === selectedPeriod.id);
  }, [shifts, selectedPeriod]);

  const filteredPeriodShifts = useMemo(() => {
    if (branchFilter === 'all') return periodShifts;
    const filteredIds = new Set(filteredEmployees.map((e) => e.id));
    return periodShifts.filter((s) =>
      s.overrideBranchId ? s.overrideBranchId === branchFilter : filteredIds.has(s.employeeId)
    );
  }, [periodShifts, branchFilter, filteredEmployees]);

  const periodScheduledMinutes = useMemo(() => {
    let minutes = 0;
    for (const s of filteredPeriodShifts) {
      if (s.restDay) continue;
      if (s.startTime && s.endTime) {
        const [sh, sm] = s.startTime.split(':').map(Number);
        const [eh, em] = s.endTime.split(':').map(Number);
        let dur = (eh * 60 + em) - (sh * 60 + sm);
        if (dur < 0) dur += 24 * 60;
        minutes += dur;
      }
      if (s.secondStart && s.secondEnd) {
        const [sh, sm] = s.secondStart.split(':').map(Number);
        const [eh, em] = s.secondEnd.split(':').map(Number);
        let dur = (eh * 60 + em) - (sh * 60 + sm);
        if (dur < 0) dur += 24 * 60;
        minutes += dur;
      }
    }
    return minutes;
  }, [filteredPeriodShifts]);

  const employeesWithPeriodShifts = useMemo(() => {
    const ids = new Set(filteredPeriodShifts.map((s) => s.employeeId));
    return filteredEmployees.filter((e) => ids.has(e.id)).length;
  }, [filteredPeriodShifts, filteredEmployees]);

  const branchMetrics = useMemo(() => {
    return branches.map((branch) => {
      const branchEmployees = employees.filter((e) => e.branchId === branch.id && e.active);
      const branchEmployeeIds = new Set(branchEmployees.map((e) => e.id));
      const branchShifts = periodShifts.filter(
        (s) => (s.overrideBranchId ? s.overrideBranchId === branch.id : branchEmployeeIds.has(s.employeeId))
      );
      let branchMins = 0;
      for (const s of branchShifts) {
        if (s.restDay) continue;
        if (s.startTime && s.endTime) {
          const [sh, sm] = s.startTime.split(':').map(Number);
          const [eh, em] = s.endTime.split(':').map(Number);
          let dur = (eh * 60 + em) - (sh * 60 + sm);
          if (dur < 0) dur += 24 * 60;
          branchMins += dur;
        }
        if (s.secondStart && s.secondEnd) {
          const [sh, sm] = s.secondStart.split(':').map(Number);
          const [eh, em] = s.secondEnd.split(':').map(Number);
          let dur = (eh * 60 + em) - (sh * 60 + sm);
          if (dur < 0) dur += 24 * 60;
          branchMins += dur;
        }
      }
      return {
        branch,
        employeeCount: branchEmployees.length,
        shiftCount: branchShifts.length,
        hours: (branchMins / 60).toFixed(1)
      };
    });
  }, [branches, employees, periodShifts]);

  const calculationSummaryByBranch = useMemo(() => {
    if (!calculation?.result) return [];
    return branches.map((branch) => {
      const branchSummaries = calculation.result.summaries.filter((s) => {
        const emp = employees.find((e) => e.id === s.employeeId);
        return emp?.branchId === branch.id;
      });
      const totalDevengado = branchSummaries.reduce((acc, s) => {
        const baseQ = s.baseMonthlySalary / 2;
        const auxT = s.baseMonthlySalary <= 2 * (settings.smlmv ?? 1423500) ? (settings.transportAllowance ?? 162000) / 2 : 0;
        return acc + baseQ + auxT + s.totalExtras + (s.adjustment || 0);
      }, 0);
      const totalExtras = branchSummaries.reduce((acc, s) => acc + s.totalExtras, 0);
      const totalHours = branchSummaries.reduce((acc, s) => {
        return acc + Object.values(s.totals).reduce((a, b) => a + b, 0);
      }, 0);

      const totalDeductions = branchSummaries.reduce((acc, s) => {
        const baseQ = s.baseMonthlySalary / 2;
        return acc + (baseQ + s.totalExtras) * 0.08;
      }, 0);
      const totalNeto = totalDevengado - totalDeductions;

      return {
        branch,
        employeeCount: branchSummaries.length,
        totalHours: totalHours.toFixed(1),
        totalExtras,
        totalDevengado,
        totalDeductions,
        totalNeto
      };
    });
  }, [calculation, branches, employees, settings]);

  const periodAdjustments = selectedPeriod
    ? adjustmentsByPeriod[selectedPeriod.id] ?? {}
    : ({} as Record<string, number>);

  const periodIntegrityIssues = selectedPeriod
    ? validatePayrollPeriodIntegrity(selectedPeriod, periods, shifts)
    : [];
  const duplicates = duplicateShiftGroups(periodShifts);
  const duplicateKeys = new Set(duplicates.map((group) => buildShiftKey(group[0].employeeId, group[0].payPeriodId, group[0].date)));
  const reviewShifts = periodShifts.filter((shift) => !duplicateKeys.has(buildShiftKey(shift.employeeId, shift.payPeriodId, shift.date)) && isShiftReviewNeeded(shift));
  const periodBoundaryReviewShifts = reviewShifts.filter(endsBeyondSelectedPeriod);
  const hasPendingBranch = Boolean(selectedPeriod && Object.keys(pendingBranches).some((key) => JSON.parse(key)[0] === selectedPeriod.id));
  const calculationBlocked = reviewShifts.length > 0 || duplicates.length > 0 || hasPendingBranch || periodIntegrityIssues.length > 0;
  const calculationResult = calculation && selectedPeriod && calculation.periodId === selectedPeriod.id &&
    calculation.shifts === shifts && calculation.employees === employees && calculation.settings === settings &&
    calculation.adjustments === adjustmentsByPeriod && !calculationBlocked ? calculation.result : null;

  const runCalculation = () => {
    if (!selectedPeriod || calculationBlocked) {
      return;
    }

    const result = aggregateDailyAndPeriod({
      shifts,
      employees,
      settings,
      periodId: selectedPeriod.id,
      period: selectedPeriod,
      periods,
      adjustments: periodAdjustments
    });

    setCalculation({ result, periodId: selectedPeriod.id, shifts, employees, settings, adjustments: adjustmentsByPeriod });
  };

  const openIntegrityWeek = (date: string, storedPeriodId: string, employeeId: string) => {
    const employeeMatches = employees.filter((employee) => employee.id === employeeId);
    if (
      !isCivilDate(date) ||
      periods.filter((period) => period.id === storedPeriodId).length !== 1 ||
      employeeMatches.length !== 1
    ) return;

    const employee = employeeMatches[0];
    const branchGroupId = branches.some((branch) => branch.id === employee.branchId)
      ? employee.branchId
      : 'unknown-branch';
    setSelectedPeriodId(storedPeriodId);
    setBranchFilter('all');
    setCollapsedBranches((previous) => {
      const next = new Set(previous);
      next.delete(branchGroupId);
      return next;
    });
    setWeekStartDate(getMondayWeekStart(date));
    setScheduleView('week');
    setActiveTab('horarios');
  };

  const openIntegrityPeriod = (periodId: string) => {
    if (periods.filter((period) => period.id === periodId).length !== 1) return;
    setSelectedPeriodId(periodId);
    setActiveTab('dashboard');
  };

  const getStoredPeriodIdForIssue = (issue: PeriodIntegrityIssue): string | undefined => {
    if (issue.code === 'shift-period-mismatch') return issue.relatedPeriodId;
    if (issue.code === 'shift-outside-period') return issue.periodId;
    return undefined;
  };

  const getShiftIssueRecovery = (issue: PeriodIntegrityIssue) => {
    if (issue.code !== 'shift-period-mismatch' && issue.code !== 'shift-outside-period') return null;

    const storedPeriodId = getStoredPeriodIdForIssue(issue);
    const storedPeriodCount = storedPeriodId
      ? periods.filter((period) => period.id === storedPeriodId).length
      : 0;
    const matchingShifts = issue.shiftId ? shifts.filter((shift) => shift.id === issue.shiftId) : [];
    const shift = matchingShifts.length === 1 ? matchingShifts[0] : undefined;
    const matchingEmployees = shift ? employees.filter((employee) => employee.id === shift.employeeId) : [];
    const employee = matchingEmployees.length === 1 ? matchingEmployees[0] : undefined;
    const shiftMatchesIssue = Boolean(shift && shift.payPeriodId === storedPeriodId && shift.date === issue.date);
    const canNavigate = Boolean(
      issue.shiftId && issue.date && isCivilDate(issue.date) && storedPeriodCount === 1 &&
      matchingShifts.length === 1 && shiftMatchesIssue && matchingEmployees.length === 1
    );
    const backupReasons: string[] = [];

    if (storedPeriodCount !== 1) {
      backupReasons.push(`el payPeriodId guardado ${storedPeriodId || '(vacío)'} no identifica un único período guardado`);
    }
    if (matchingShifts.length !== 1 || !shiftMatchesIssue) {
      backupReasons.push(`no existe un registro único del turno ${issue.shiftId ?? '(sin ID)'}`);
    }
    if (shift && matchingEmployees.length !== 1) {
      backupReasons.push(`no existe un empleado único guardado con ID ${shift.employeeId}`);
    }
    if (!issue.date || !isCivilDate(issue.date)) {
      backupReasons.push('la fecha del turno no permite abrir una semana válida');
    }

    return {
      storedPeriodId,
      employeeId: employee?.id,
      canNavigate,
      backupOnly: !canNavigate,
      backupMessage: `No se ofrece enlace a Horarios porque ${backupReasons.join('; ')}. Para este registro, la recuperación disponible es una copia local anterior que sepas válida.`
    };
  };

  const hasBackupOnlyShiftRecovery = periodIntegrityIssues.some((issue) =>
    Boolean(getShiftIssueRecovery(issue)?.backupOnly)
  );

  const upsertShiftForPeriod = (employeeId: string, periodId: string, date: string, patch: Partial<Shift>): Shift | undefined => {
    const key = buildShiftKey(employeeId, periodId, date);
    if (shifts.filter((item) => buildShiftKey(item.employeeId, item.payPeriodId, item.date) === key).length > 1) return undefined;
    const existing = shiftsByKey.get(key);

    const base: Shift =
      existing ?? {
        id: uid('shift'),
        employeeId,
        payPeriodId: periodId,
        date,
        breakMinutes: 0,
        restDay: false
      };

    const next = { ...base, ...patch };

    setShifts((prev) => {
      const withoutCurrent = prev.filter((item) => buildShiftKey(item.employeeId, item.payPeriodId, item.date) !== key);
      return [...withoutCurrent, next];
    });
    setCalculation(null);

    return next;
  };

  const upsertShift = (employeeId: string, date: string, patch: Partial<Shift>): Shift | undefined =>
    selectedPeriod ? upsertShiftForPeriod(employeeId, selectedPeriod.id, date, patch) : undefined;

  const getWeekCellKey = (employee: Employee, day: EmployeeWeekDay): string | undefined =>
    day.periodResolution.status === 'available'
      ? buildShiftKey(employee.id, day.periodResolution.period.id, day.date)
      : undefined;

  const clearWeekDraft = (cellKey: string) => {
    setPendingBranches((previous) => {
      const next = { ...previous };
      delete next[cellKey];
      return next;
    });
  };

  const toggleWeekDay = (employee: Employee, day: EmployeeWeekDay) => {
    const cellKey = getWeekCellKey(employee, day);
    if (!cellKey || day.state === 'duplicate' || day.state === 'period-mismatch') return;
    setOpenCell((previous) => previous === cellKey ? null : cellKey);
    setCustomizingCells((previous) => ({ ...previous, [cellKey]: false }));
  };

  const changeWeekBranch = (employee: Employee, day: EmployeeWeekDay, branchId: string) => {
    const cellKey = getWeekCellKey(employee, day);
    if (!cellKey || day.state === 'review' || day.state === 'duplicate' || day.state === 'period-mismatch') {
      setScheduleNotice(`Revisa primero el turno de ${employee.fullName} (${day.date}) antes de cambiar la sede.`);
      return;
    }
    setCalculation(null);
    setPendingBranches((previous) => ({ ...previous, [cellKey]: branchId }));
  };

  const cancelWeekBranch = (employee: Employee, day: EmployeeWeekDay) => {
    const cellKey = getWeekCellKey(employee, day);
    if (cellKey) clearWeekDraft(cellKey);
  };

  const saveWeekAssignment = (
    employee: Employee,
    day: EmployeeWeekDay,
    branchId: string,
    patch: Partial<Shift>,
    allowReview = false
  ) => {
    if (day.periodResolution.status !== 'available') return;
    if (day.state === 'duplicate' || day.state === 'period-mismatch' || (day.state === 'review' && !allowReview)) {
      setScheduleNotice(`Revisa el turno de ${employee.fullName} (${day.date}) antes de reemplazarlo.`);
      return;
    }
    const cellKey = buildShiftKey(employee.id, day.periodResolution.period.id, day.date);
    const saved = upsertShiftForPeriod(employee.id, day.periodResolution.period.id, day.date, {
      ...patch,
      overrideBranchId: branchId === employee.branchId ? undefined : branchId
    });
    if (!saved) {
      setScheduleNotice(`No se modificó ${employee.fullName} (${day.date}): hay registros duplicados que requieren revisión.`);
      return;
    }
    clearWeekDraft(cellKey);
    setOpenCell(null);
    setCustomizingCells((previous) => ({ ...previous, [cellKey]: false }));
    setScheduleNotice(`${employee.fullName} · ${day.date}: asignación guardada.`);
  };

  const assignWeekTemplate = (employee: Employee, day: EmployeeWeekDay, branchId: string, template: ShiftTemplate) => {
    saveWeekAssignment(employee, day, branchId, templateFields(template));
  };

  const assignWeekDayOff = (employee: Employee, day: EmployeeWeekDay, branchId: string) => {
    saveWeekAssignment(employee, day, branchId, {
      restDay: true,
      templateId: undefined,
      startTime: undefined,
      endTime: undefined,
      secondStart: undefined,
      secondEnd: undefined,
      breakMinutes: 0
    });
  };

  const toggleWeekCustom = (employee: Employee, day: EmployeeWeekDay) => {
    const cellKey = getWeekCellKey(employee, day);
    if (!cellKey || day.state === 'duplicate' || day.state === 'period-mismatch') return;
    setOpenCell(cellKey);
    setCustomizingCells((previous) => ({ ...previous, [cellKey]: !previous[cellKey] }));
  };

  const saveWeekCustom = (employee: Employee, day: EmployeeWeekDay, branchId: string, patch: Partial<Shift>) => {
    saveWeekAssignment(employee, day, branchId, patch, true);
  };

  const fillDefaultsForPeriod = () => {
    if (!selectedPeriod) return;
    const missing: string[] = [];
    for (const employee of filteredEmployees) {
      const branch = branchesMap.get(employee.branchId);
      for (const date of periodDates) {
        const cell = buildShiftKey(employee.id, selectedPeriod.id, date);
        if (shiftsByKey.has(cell)) continue;
        if (pendingBranches[cell]) {
          missing.push(`${employee.fullName} (${date}, cambio de sede pendiente)`);
          continue;
        }
        const template = normalTemplateForEmployee(branch, employee, date);
        if (!template) {
          missing.push(`${employee.fullName} (${branch?.name ?? 'sede no disponible'}, ${date}${employee.role ? `, ${employee.role}` : ', sin rol'})`);
          continue;
        }
        upsertShift(employee.id, date, templateFields(template));
      }
    }
    setScheduleNotice(missing.length ? `No se precargó: ${missing.join('; ')}. Revisa sede, rol y plantilla para la fecha.` : 'Precarga terminada. Las franjas de plantilla son provisionales.');
  };

  const addEmployee = () => {
    if (!newEmployee.fullName.trim() || !newEmployee.branchId || Number(newEmployee.baseMonthlySalary) <= 0) {
      setEmployeeFormError('Por favor completa el nombre completo, la sede y un salario mensual mayor a 0.');
      return;
    }
    if (newEmployee.branchId === 'branch-avenida' && !newEmployee.role) {
      setEmployeeFormError('Para la sede Avenida debes seleccionar el rol operativo (Sala o Domicilio).');
      return;
    }
    const cleanPin = newEmployee.pin?.trim();
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      setEmployeeFormError('El PIN de acceso debe tener entre 4 y 6 dígitos numéricos.');
      return;
    }
    setEmployeeFormError(null);
    const cleanDoc = newEmployee.documentId.trim();
    const fallbackPin = cleanDoc.length >= 4 ? cleanDoc.slice(-4) : '1234';
    const employee: Employee = {
      id: uid('emp'),
      companyId: seededCompany.id,
      branchId: newEmployee.branchId,
      fullName: newEmployee.fullName.trim(),
      documentId: cleanDoc || undefined,
      baseMonthlySalary: Number(newEmployee.baseMonthlySalary),
      active: true,
      role: (newEmployee.role as EmployeeRole) || undefined,
      habitualShiftKind: newEmployee.habitualShiftKind || undefined,
      pin: cleanPin || fallbackPin
    };

    setEmployees((prev) => [...prev, employee]);
    setNewEmployee((prev) => ({
      ...prev,
      fullName: '',
      documentId: '',
      role: '',
      habitualShiftKind: '',
      pin: ''
    }));
  };

  const applyWeeklyLoad = (employee: Employee, reviewedPlan: WeeklyLoadPlan) => {
    const schedule = allEmployeeWeekSchedules.find((item) => item.employee.id === employee.id);
    if (!schedule) return;
    const plan = buildWeeklyLoadPlan({
      schedule,
      branches,
      kind: reviewedPlan.kind,
      branchId: reviewedPlan.branchId,
      pendingBranches,
      restDayWeekday: reviewedPlan.restDayWeekday
    });
    if (!weeklyLoadPlansMatch(reviewedPlan, plan)) {
      setScheduleNotice(`La semana de ${employee.fullName} cambió después de la vista previa. No se aplicó ningún cambio; revisa la carga nuevamente.`);
      return;
    }
    let applied = 0;
    let replaced = 0;
    let added = 0;
    for (const assignment of plan.assignments) {
      const saved = upsertShiftForPeriod(employee.id, assignment.payPeriodId, assignment.date, {
        ...templateFields(assignment.template),
        overrideBranchId: assignment.branchId === employee.branchId ? undefined : assignment.branchId
      });
      if (saved) {
        applied += 1;
        if (assignment.replaces) replaced += 1;
        else added += 1;
      }
    }
    for (const restAssignment of plan.restDayAssignments ?? []) {
      const saved = upsertShiftForPeriod(employee.id, restAssignment.payPeriodId, restAssignment.date, {
        restDay: true,
        templateId: undefined,
        startTime: undefined,
        endTime: undefined,
        secondStart: undefined,
        secondEnd: undefined,
        breakMinutes: 0,
        overrideBranchId: restAssignment.branchId === employee.branchId ? undefined : restAssignment.branchId
      });
      if (saved) {
        applied += 1;
        if (restAssignment.replaces) replaced += 1;
        else added += 1;
      }
    }
    const totalPlanned = plan.assignments.length + (plan.restDayAssignments?.length ?? 0);
    const omitted = plan.skipped.length + (totalPlanned - applied);
    const protectedCount = plan.skipped.filter(isProtectedWeeklyLoadSkip).length;
    setScheduleNotice(
      applied > 0
        ? `Carga aplicada a ${employee.fullName} para la semana ${plan.weekStartDate}: ${replaced} turno(s) reemplazado(s) y ${added} nuevo(s). Se omitieron ${omitted} fecha(s), incluidas ${protectedCount} protegida(s); los días libres y las fechas con revisión/conflicto se conservaron.`
        : `No se aplicaron turnos a ${employee.fullName}: no hay fechas seguras disponibles para la semana ${plan.weekStartDate}. Se conservaron ${protectedCount} fecha(s) protegida(s) y se omitieron ${omitted} en total.`
    );
  };

  const saveNewPeriod = (period: PayPeriod): boolean => {
    const issues = validatePayPeriodRange(period, periods);
    if (issues.length > 0) {
      setPeriodCreationError(`${issues.map((issue) => issue.message).join(' ')} El período no se creó.`);
      return false;
    }

    setPeriodCreationError('');
    setPeriods((prev) => [period, ...prev]);
    setSelectedPeriodId(period.id);
    return true;
  };

  const createPeriodRange = (startDate: string, endDate: string): boolean => {
    const period: PayPeriod = {
      id: uid('period'),
      companyId: seededCompany.id,
      startDate,
      endDate,
      label: buildPeriodLabel(startDate, endDate)
    };
    return saveNewPeriod(period);
  };

  const enableMissingQuincenas = (periodsToCreate?: PayPeriod[]) => {
    const weekDates = getScheduleWeekDates({
      startDate: weekStartDate,
      endDateExclusive: addDaysToDate(weekStartDate, 7)
    });
    const targets =
      periodsToCreate && periodsToCreate.length > 0
        ? periodsToCreate
        : getMissingQuincenasForDates(weekDates, periods);

    if (targets.length === 0) return;

    setPeriods((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const toAdd = targets.filter((t) => !existingIds.has(t.id));
      if (toAdd.length === 0) return prev;
      return [...toAdd, ...prev];
    });

    setSelectedPeriodId(targets[0].id);
    setScheduleNotice(
      `Se habilitaron ${targets.length} quincena(s) para esta semana (${targets.map((t) => t.label).join(', ')}). Ya puedes asignar turnos en todos los días.`
    );
  };

  const applyBrush = (employee: Employee, date: string) => {
    if (!activeBrush || !selectedPeriod) {
      return;
    }

    const cell = buildShiftKey(employee.id, selectedPeriod.id, date);
    if (pendingBranches[cell]) {
      setScheduleNotice('Hay un cambio de sede pendiente en esta celda. Asigna el turno desde el selector o cancela el cambio.');
      return;
    }
    if (duplicateKeys.has(cell)) {
      setScheduleNotice('Hay turnos duplicados en esta celda. Exporta una copia local y contacta a soporte; no se modificaron.');
      return;
    }
    const previousShift = shiftsByKey.get(cell);
    if (previousShift && isShiftReviewNeeded(previousShift) && !isEmptyShift(previousShift)) {
      setScheduleNotice(`Revisa el turno de ${employee.fullName} (${date}) con Personalizar antes de reemplazarlo.`);
      return;
    }
    const previousShiftJson = previousShift ? JSON.stringify(previousShift) : null;
    const branch = branchesMap.get(getEffectiveBranchId(employee, previousShift));

    let assignedShift: Shift | undefined;
    if (activeBrush === 'descanso') {
      assignedShift = upsertShift(employee.id, date, {
        restDay: true,
        templateId: undefined,
        startTime: undefined,
        endTime: undefined,
        secondStart: undefined,
        secondEnd: undefined,
        breakMinutes: 0
      });
    } else {
      const template = resolveTemplateForDate(branch, date, {
        role: employee.role,
        kind: activeBrush
      });
      if (!template) {
        setScheduleNotice(`No hay plantilla para ${employee.fullName} (${branch?.name ?? 'sede no disponible'}, ${date}${employee.role ? `, ${employee.role}` : ', sin rol'}). Revisa sede, rol y tipo.`);
        return;
      }
      assignedShift = upsertShift(employee.id, date, templateFields(template));
    }

    if (!assignedShift) {
      return;
    }

    setOpenCell(null);
    setCustomizingCells((prev) => ({ ...prev, [cell]: false }));
    setSessionAssignments((prev) => [
      ...prev,
      {
        id: uid('session'),
        employeeId: employee.id,
        employeeName: employee.fullName,
        date,
        kind: activeBrush,
        previousShiftJson,
        assignedShiftJson: JSON.stringify(assignedShift)
      }
    ]);
  };

  const undoAssignment = (assignment: SessionAssignment) => {
    if (selectedPeriod && canRestoreAssignment(sessionAssignments, shifts, assignment, selectedPeriod.id)) {
      setShifts((prev) => restoreAssignmentInList(prev, assignment, selectedPeriod.id));
    }
    setSessionAssignments((prev) => prev.filter((item) => item.id !== assignment.id));
  };

  const undoAllSession = () => {
    if (!selectedPeriod) {
      return;
    }
    const toUndo = [...sessionAssignments].reverse();
    setShifts((prev) =>
      toUndo.reduce((items, assignment) => restoreAssignmentInList(items, assignment, selectedPeriod.id), prev)
    );
    setSessionAssignments([]);
  };

  const updateAdjustment = (employeeId: string, value: number) => {
    if (!selectedPeriod) {
      return;
    }

    setAdjustmentsByPeriod((prev) => ({
      ...prev,
      [selectedPeriod.id]: {
        ...(prev[selectedPeriod.id] ?? {}),
        [employeeId]: value
      }
    }));
  };

  const exportExcel = async () => {
    if (!selectedPeriod || !calculationResult) {
      return;
    }

    await exportPayrollExcel({
      period: selectedPeriod,
      employees,
      branches,
      shifts,
      result: calculationResult
    });
  };

  const formatConcepts = (shift: Shift | undefined) => {
    if (!shift || periodIntegrityIssues.length > 0 || isShiftReviewNeeded(shift)) {
      return '';
    }

    const totals = calculateShiftTotals(shift, settings);

    const concepts = [
      ['ORD', totals.ORD],
      ['RN', totals.RN],
      ['HED', totals.HED],
      ['HEN', totals.HEN],
      ['DOMIN. DIURNO', totals.DOM08],
      ['DOMIN. NOCTURNO', totals.DOM18],
      ['RN DOM', totals.RN_DOM],
      ['HED DOM', totals.HED_DOM],
      ['HEN DOM', totals.HEN_DOM]
    ]
      .filter(([, hours]) => Number(hours) > 0)
      .map(([label, hours]) => `${label} ${fixed2(Number(hours))}`);

    return concepts.join(' · ');
  };

  const weekActions: EmployeeWeekActions = {
    onToggleDay: (employee, day) => toggleWeekDay(employee, day),
    onChangeBranch: (employee, day, _cellKey, branchId) => changeWeekBranch(employee, day, branchId),
    onCancelBranch: (employee, day) => cancelWeekBranch(employee, day),
    onAssignTemplate: (employee, day, branchId, template) => assignWeekTemplate(employee, day, branchId, template),
    onAssignDayOff: (employee, day, branchId) => assignWeekDayOff(employee, day, branchId),
    onToggleCustom: (employee, day) => toggleWeekCustom(employee, day),
    onSaveCustom: (employee, day, branchId, patch) => saveWeekCustom(employee, day, branchId, patch),
    onApplyWeeklyLoad: applyWeeklyLoad,
    onEnableMissingQuincenas: enableMissingQuincenas
  };

  if (viewMode === 'login') {
    return (
      <main className="app-shell">
        <EmployeeLogin
          employees={employees}
          settings={settings}
          onLoginSuccess={(emp) => {
            setCurrentEmployeeId(emp.id);
            setStoredEmployeeSession({
              employeeId: emp.id,
              authenticatedAt: new Date().toISOString()
            });
            setViewMode('employee');
          }}
          onAdminLoginSuccess={() => setViewMode('admin')}
          onCancel={() => setViewMode('admin')}
          allowCancel={true}
        />
      </main>
    );
  }

  const loggedInEmployee = employees.find((e) => e.id === currentEmployeeId);
  if (viewMode === 'employee') {
    if (!loggedInEmployee) {
      return (
        <main className="app-shell">
          <EmployeeLogin
            employees={employees}
            settings={settings}
            onLoginSuccess={(emp) => {
              setCurrentEmployeeId(emp.id);
              setStoredEmployeeSession({
                employeeId: emp.id,
                authenticatedAt: new Date().toISOString()
              });
              setViewMode('employee');
            }}
            onAdminLoginSuccess={() => setViewMode('admin')}
            onCancel={() => setViewMode('admin')}
            allowCancel={true}
          />
        </main>
      );
    }
    return (
      <main className="app-shell">
        <EmployeePortal
          employee={loggedInEmployee}
          shifts={shifts}
          branches={branches}
          periods={periods}
          settings={settings}
          onLogout={() => {
            setStoredEmployeeSession(null);
            setCurrentEmployeeId(null);
            setViewMode('login');
          }}
          onSwitchToAdmin={() => setAdminPinModalOpen(true)}
          onUpdateEmployeePin={(empId, newPin) => {
            setEmployees((prev) =>
              prev.map((e) => (e.id === empId ? { ...e, pin: newPin } : e))
            );
          }}
        />
        {adminPinModalOpen && (
          <div className="modal-backdrop">
            <div className="modal-card panel">
              <h3>Acceso a Modo Administrador</h3>
              <p className="muted">Ingresa el PIN maestro para entrar al panel de gestión.</p>
              {adminPinError && (
                <div className="login-error-alert" role="alert">
                  <span>{adminPinError}</span>
                </div>
              )}
              <label>
                <span>PIN de Administrador</span>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={adminPinInput}
                  onChange={(e) => {
                    setAdminPinInput(e.target.value);
                    setAdminPinError(null);
                  }}
                  autoFocus
                />
              </label>
              <div className="row" style={{ marginTop: '12px' }}>
                <button
                  className="primary"
                  onClick={() => {
                    if (verifyAdminPin(settings, adminPinInput)) {
                      setAdminPinModalOpen(false);
                      setAdminPinInput('');
                      setAdminPinError(null);
                      setViewMode('admin');
                    } else {
                      setAdminPinError('PIN de Administrador incorrecto.');
                    }
                  }}
                >
                  Ingresar
                </button>
                <button
                  className="subtle"
                  onClick={() => {
                    setAdminPinModalOpen(false);
                    setAdminPinInput('');
                    setAdminPinError(null);
                  }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    );
  }

  return (
    <div className="app-shell">
      <section className="panel grid admin-header-panel">
        <div className="admin-header-row">
          <div>
            <div className="brand-logo-pill">
              <Building2 size={20} color="#D97706" />
              <span className="brand-name">Sándwich Qbano</span>
            </div>
            <h1 className="admin-app-title">Gestión de Nómina Quincenal</h1>
            <small className="muted">
              Cali, Colombia · Zona horaria America/Bogota · Almacenamiento local
            </small>
          </div>
          <div className="admin-header-actions" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button
              type="button"
              className="subtle btn-lock-admin"
              onClick={() => {
                sessionStorage.removeItem('qbano_admin_unlocked');
                setViewMode('login');
              }}
              title="Bloquear sesión de administrador"
            >
              <Lock size={16} />
              <span>Bloquear Admin</span>
            </button>
            <button
              type="button"
              className="primary btn-portal-switch"
              onClick={() => {
                if (currentEmployeeId && employees.some((e) => e.id === currentEmployeeId)) {
                  setViewMode('employee');
                } else {
                  setViewMode('login');
                }
              }}
            >
              <UserCheck size={18} />
              <span>Portal Empleados</span>
            </button>
          </div>
        </div>
        <div className="nav">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              className={activeTab === tab.id ? 'active' : ''}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {activeTab === 'dashboard' && (
        <section className="panel grid dashboard-panel">
          <div className="dashboard-header-row">
            <div>
              <h2>1. Dashboard</h2>
              <p className="dashboard-subtitle">
                Centro de mando y resumen quincenal. Sigue la ruta interactiva de 4 pasos o revisa el estado de tus sedes en tiempo real.
              </p>
            </div>
            {selectedPeriod && (
              <div className="dashboard-period-badge">
                <Calendar size={18} />
                <span>{selectedPeriod.label}</span>
              </div>
            )}
          </div>

          <div className="grid grid-2 dashboard-filters-row">
            <label>
              Periodo de pago
              <select
                value={selectedPeriod?.id ?? ''}
                onChange={(event) => setSelectedPeriodId(event.target.value)}
              >
                {periods.map((period, index) => (
                  <option key={`${period.id}-${index}`} value={period.id}>
                    {period.label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Filtro sede
              <select value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}>
                <option value="all">Todas</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Ruta interactiva en 4 pasos */}
          <div className="payroll-flow-card">
            <div className="flow-card-header">
              <Sparkles size={20} color="#D97706" />
              <h3>Ruta de Nómina Quincenal (Flujo de 4 Pasos)</h3>
            </div>
            <div className="flow-steps-grid">
              <div className="flow-step-item">
                <div className="flow-step-num">1</div>
                <div className="flow-step-body">
                  <strong>Período y Quincena</strong>
                  <p>Selecciona la quincena o crea nuevos períodos abajo.</p>
                  <button
                    type="button"
                    className="subtle small"
                    onClick={() => setShowPeriodManager((prev) => !prev)}
                  >
                    {showPeriodManager ? 'Ocultar calendario' : 'Gestionar períodos'}
                  </button>
                </div>
              </div>

              <div className="flow-step-item">
                <div className="flow-step-num">2</div>
                <div className="flow-step-body">
                  <strong>Colaboradores</strong>
                  <p>Verifica el personal de cada sede y sus salarios base.</p>
                  <button
                    type="button"
                    className="subtle small"
                    onClick={() => setActiveTab('empleados')}
                  >
                    Ver colaboradores ({filteredEmployees.length})
                  </button>
                </div>
              </div>

              <div className="flow-step-item">
                <div className="flow-step-num">3</div>
                <div className="flow-step-body">
                  <strong>Malla de Horarios</strong>
                  <p>Carga turnos semanales en 1 clic o pinta con el pincel.</p>
                  <button
                    type="button"
                    className="primary small"
                    onClick={() => setActiveTab('horarios')}
                  >
                    Programar horarios →
                  </button>
                </div>
              </div>

              <div className="flow-step-item">
                <div className="flow-step-num">4</div>
                <div className="flow-step-body">
                  <strong>Cálculo y Liquidación</strong>
                  <p>Genera recargos legales, seguridad social y exporta a Excel.</p>
                  <button
                    type="button"
                    className="subtle small"
                    onClick={() => setActiveTab('calculo')}
                  >
                    Liquidar nómina
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 4 KPIs Ejecutivos */}
          <div className="dashboard-kpi-grid">
            <div className="kpi-card">
              <div className="kpi-icon"><Users size={22} color="#2563EB" /></div>
              <div className="kpi-content">
                <span className="kpi-label">Colaboradores Activos</span>
                <span className="kpi-value">{filteredEmployees.length}</span>
                <span className="kpi-sub">{employeesWithPeriodShifts} con turnos asignados</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-icon"><Clock size={22} color="#059669" /></div>
              <div className="kpi-content">
                <span className="kpi-label">Horas en Quincena</span>
                <span className="kpi-value">{(periodScheduledMinutes / 60).toFixed(1)} h</span>
                <span className="kpi-sub">Programadas en quincena activa</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-icon"><CheckCircle2 size={22} color="#D97706" /></div>
              <div className="kpi-content">
                <span className="kpi-label">Turnos Registrados</span>
                <span className="kpi-value">{filteredPeriodShifts.length}</span>
                <span className="kpi-sub">
                  {branchFilter === 'all' ? `En ${branches.length} sedes operativas` : `En ${branchesMap.get(branchFilter)?.name ?? 'sede'}`}
                </span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-icon"><DollarSign size={22} color="#7C3AED" /></div>
              <div className="kpi-content">
                <span className="kpi-label">Estado de Nómina</span>
                <span className="kpi-value" style={{ fontSize: '1.15rem' }}>
                  {calculationResult ? 'Liquidada' : periodShifts.length > 0 ? 'Listo para cálculo' : 'Sin turnos'}
                </span>
                <span className="kpi-sub">
                  {calculationResult ? 'Resumen y Excel listos' : 'Pendiente en Cálculo'}
                </span>
              </div>
            </div>
          </div>

          {/* Comparativa por Sedes */}
          <div className="dashboard-branches-section">
            <h3>Estado Operativo por Sede</h3>
            <div className="branch-cards-grid">
              {branchMetrics.map(({ branch, employeeCount, shiftCount, hours }) => (
                <div key={branch.id} className="branch-status-card">
                  <div className="branch-card-header">
                    <span className={`branch-badge branch-badge-${branch.id.replace('branch-', '')}`}>
                      {branch.name}
                    </span>
                    <span className="badge">{employeeCount} colaboradores</span>
                  </div>
                  <div className="branch-card-metrics">
                    <div>
                      <small className="muted">Turnos en quincena</small>
                      <strong>{shiftCount} turnos</strong>
                    </div>
                    <div>
                      <small className="muted">Horas totales</small>
                      <strong>{hours} h</strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="subtle small btn-branch-jump"
                    onClick={() => {
                      setBranchFilter(branch.id);
                      setActiveTab('horarios');
                    }}
                  >
                    Ir a Horarios de {branch.name} →
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Calendario de Períodos Quincenales */}
          <div className="dashboard-period-section">
            <div className="period-manager-container">
              <PeriodCalendar
                periods={periods}
                initialMonth={isCivilDate(selectedPeriod?.startDate) ? selectedPeriod.startDate.slice(0, 7) : getCurrentCalendarMonth()}
                creationError={periodCreationError}
                onCreatePeriod={createPeriodRange}
                onClearError={() => setPeriodCreationError('')}
              />
            </div>
          </div>

          <small className="muted">
            Empleados activos visibles: {filteredEmployees.length} | Días del periodo: {periodDates.length}
          </small>
        </section>
      )}

      {activeTab === 'empleados' && (
        <section className="panel grid">
          <h2>2. Empleados</h2>
          {employeeFormError && (
            <div className="message-alert message-alert-danger" role="alert" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0.75rem 1rem', background: '#FEE2E2', color: '#991B1B', borderRadius: '8px', border: '1px solid #FCA5A5' }}>
              <AlertTriangle size={18} />
              <span>{employeeFormError}</span>
            </div>
          )}
          <div className="grid employees-form-grid">
            <label>
              Nombre completo
              <input
                placeholder="Ej. Laura Martínez"
                value={newEmployee.fullName}
                onChange={(event) =>
                  setNewEmployee((prev) => ({ ...prev, fullName: event.target.value }))
                }
              />
            </label>
            <label>
              Documento
              <input
                placeholder="Cédula de ciudadanía"
                value={newEmployee.documentId}
                onChange={(event) =>
                  setNewEmployee((prev) => ({ ...prev, documentId: event.target.value }))
                }
              />
            </label>
            <label>
              Sede
              <select
                value={newEmployee.branchId}
                onChange={(event) =>
                  setNewEmployee((prev) => ({ ...prev, branchId: event.target.value }))
                }
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Básico mensual
              <input
                type="number"
                min={0}
                value={newEmployee.baseMonthlySalary}
                onChange={(event) =>
                  setNewEmployee((prev) => ({
                    ...prev,
                    baseMonthlySalary: Number(event.target.value)
                  }))
                }
              />
              <small className="muted">Equivalente: {pesos(Number(newEmployee.baseMonthlySalary) || 0)}</small>
            </label>
            {newEmployee.branchId === 'branch-avenida' && (
              <label>
                Rol
                <select
                  value={newEmployee.role}
                  onChange={(event) =>
                    setNewEmployee((prev) => ({ ...prev, role: event.target.value }))
                  }
                >
                  <option value="">Seleccione...</option>
                  <option value="sala">Sala</option>
                  <option value="domicilio">Domicilio</option>
                </select>
              </label>
            )}
            <label>
              Turno habitual (opcional)
              <select
                value={newEmployee.habitualShiftKind}
                onChange={(event) => setNewEmployee((prev) => ({
                  ...prev,
                  habitualShiftKind: event.target.value as ScheduledShiftKind | ''
                }))}
              >
                <option value="">Sin definir</option>
                <option value="normal">Normal</option>
                <option value="partido">Partido</option>
                <option value="doblado">Doblado</option>
              </select>
              <small className="muted">Es una sugerencia; no asigna turnos automáticamente.</small>
            </label>
            <label>
              PIN de acceso (opcional, 4 a 6 dígitos)
              <input
                type="text"
                maxLength={6}
                placeholder="Ej. 1234"
                value={newEmployee.pin}
                onChange={(event) =>
                  setNewEmployee((prev) => ({ ...prev, pin: event.target.value }))
                }
              />
              <small className="muted">Por defecto toma los últimos 4 dígitos del documento.</small>
            </label>
          </div>
          <div className="row" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="primary" onClick={addEmployee}>
              Crear empleado
            </button>
          </div>

          <div className="table-filter-pills">
            <span className="muted small">Filtrar colaboradores:</span>
            <button
              type="button"
              className={`chip chip-filter ${branchFilter === 'all' ? 'chip-active-neutral' : ''}`}
              onClick={() => setBranchFilter('all')}
            >
              Todas ({employees.length})
            </button>
            {branches.map((b) => {
              const count = employees.filter((e) => e.branchId === b.id).length;
              return (
                <button
                  key={b.id}
                  type="button"
                  className={`chip chip-filter ${branchFilter === b.id ? 'chip-active-neutral' : ''}`}
                  onClick={() => setBranchFilter(b.id)}
                >
                  {b.name} ({count})
                </button>
              );
            })}
          </div>

          <div className="table-wrap employees-table-wrap">
            <table className="employees-table compact-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Documento</th>
                  <th>Sede</th>
                  <th>Rol</th>
                  <th>Turno habitual</th>
                  <th>Básico</th>
                  <th>PIN Acceso</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {employees
                  .filter((e) => branchFilter === 'all' || e.branchId === branchFilter)
                  .map((employee) => (
                  <tr key={employee.id}>
                    <td data-label="Nombre"><strong>{employee.fullName}</strong></td>
                    <td data-label="Documento">{employee.documentId ?? '-'}</td>
                    <td data-label="Sede">
                      <span className={`branch-badge branch-badge-${branchClassSuffix(employee.branchId)}`}>
                        {branchesMap.get(employee.branchId)?.name}
                      </span>
                    </td>
                    <td data-label="Rol">
                      {employee.branchId === 'branch-avenida' ? (
                        <select
                          value={employee.role ?? ''}
                          onChange={(event) =>
                            setEmployees((prev) =>
                              prev.map((item) =>
                                item.id === employee.id
                                   ? { ...item, role: (event.target.value as EmployeeRole) || undefined }
                                  : item
                              )
                            )
                          }
                        >
                          <option value="">Sin rol</option>
                          <option value="sala">Sala</option>
                          <option value="domicilio">Domicilio</option>
                        </select>
                      ) : (
                        <span className="muted">No aplica</span>
                      )}
                    </td>
                    <td data-label="Turno habitual">
                      <select
                        aria-label={`Turno habitual de ${employee.fullName}`}
                        value={employee.habitualShiftKind ?? ''}
                        onChange={(event) => {
                          const habitualShiftKind = (event.target.value as ScheduledShiftKind | '') || undefined;
                          setEmployees((prev) => prev.map((item) => item.id === employee.id
                            ? { ...item, habitualShiftKind }
                            : item));
                          setCalculation(null);
                        }}
                      >
                        <option value="">Sin definir</option>
                        <option value="normal">Normal</option>
                        <option value="partido">Partido</option>
                        <option value="doblado">Doblado</option>
                      </select>
                    </td>
                    <td data-label="Básico">{pesos(employee.baseMonthlySalary)}</td>
                    <td data-label="PIN Acceso">
                      <div className="pin-input-group">
                        <input
                          type={showPins[employee.id] ? 'text' : 'password'}
                          maxLength={6}
                          value={employee.pin ?? (employee.documentId && employee.documentId.length >= 4 ? employee.documentId.slice(-4) : '1234')}
                          onChange={(event) => {
                            const val = event.target.value;
                            setEmployees((prev) =>
                              prev.map((item) => (item.id === employee.id ? { ...item, pin: val } : item))
                            );
                          }}
                          aria-label={`PIN de ${employee.fullName}`}
                        />
                        <button
                          type="button"
                          className="pin-toggle-btn"
                          title={showPins[employee.id] ? 'Ocultar PIN' : 'Ver PIN'}
                          onClick={() => setShowPins((prev) => ({ ...prev, [employee.id]: !prev[employee.id] }))}
                        >
                          {showPins[employee.id] ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </td>
                    <td data-label="Estado">
                      <button
                        className={employee.active ? 'status-pill-active' : 'status-pill-inactive'}
                        onClick={() =>
                          setEmployees((prev) =>
                            prev.map((item) =>
                              item.id === employee.id ? { ...item, active: !item.active } : item
                            )
                          )
                        }
                      >
                        {employee.active ? 'Activo' : 'Inactivo'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="demo-reset-box" style={{ marginTop: '2rem', padding: '1rem', border: '1px dashed #cbd5e1', borderRadius: '8px', background: '#f8fafc' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
              <div>
                <strong>Zona de Pruebas y Demostración</strong>
                <p className="muted small" style={{ margin: 0 }}>
                  Restablece los datos a los 3 colaboradores por sede (9 en total), quincenas y turnos iniciales.
                </p>
              </div>
              <button
                type="button"
                className="subtle"
                onClick={() => {
                  if (window.confirm('¿Restablecer los datos demo a los 3 empleados iniciales por sede (9 en total), quincenas y sus turnos?')) {
                    setEmployees(seededEmployees);
                    setPeriods(seededPayPeriods);
                    setShifts(seededShifts);
                    setCalculation(null);
                  }
                }}
                title="Restablece la lista inicial con 3 empleados por sede y quincenas"
              >
                Restablecer demo (3 empleados por sede + quincenas)
              </button>
            </div>
          </div>
        </section>
      )}

      {activeTab === 'horarios' && (
        <section className="panel grid">
          <h2>3. Horarios</h2>
          <div className="schedule-view-toggle" role="group" aria-label="Vista de horarios">
            <button
              type="button"
              aria-pressed={scheduleView === 'week'}
              className={scheduleView === 'week' ? 'active' : ''}
              onClick={() => setScheduleView('week')}
            >
              Semana
            </button>
            <button
              type="button"
              aria-pressed={scheduleView === 'quincena'}
              className={scheduleView === 'quincena' ? 'active' : ''}
              onClick={() => setScheduleView('quincena')}
            >
              Quincena y pincel
            </button>
          </div>
          <label className="schedule-branch-filter">
            Filtrar sede
            <select value={branchFilter} onChange={(event) => setBranchFilter(event.target.value)}>
              <option value="all">Todas las sedes</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>

          {scheduleView === 'week' ? (
            <>
              <WeekNavigator weekStart={weekStartDate} onChange={setWeekStartDate} />
              {scheduleNotice && <p role="status" className="schedule-notice">{scheduleNotice}</p>}
              <p className="week-template-note">Las plantillas son provisionales. “Horas asignadas” suma tramos programados sin descontar pausas ni aplicar cálculos de nómina.</p>
              <WeekSchedule
                schedules={weekSchedules}
                branches={branches}
                periods={periods}
                shifts={shifts}
                week={selectedWeek}
                branchFilter={branchFilter}
                collapsedBranches={collapsedBranches}
                onToggleBranch={(branchId) => setCollapsedBranches((previous) => {
                  const next = new Set(previous);
                  if (next.has(branchId)) next.delete(branchId);
                  else next.add(branchId);
                  return next;
                })}
                collapsedEmployees={collapsedEmployees}
                onToggleEmployee={toggleEmployeeCollapsed}
                onSetEmployeesCollapsed={setEmployeesCollapsed}
                openCell={openCell}
                customizingCells={customizingCells}
                pendingBranches={pendingBranches}
                actions={weekActions}
              />
            </>
          ) : (
            <div className="quincena-schedule">
          {periodIntegrityIssues.length > 0 && <div role="alert" className="period-integrity-preview-warning schedule-notice">
            <p>Conceptos y horas de nómina no disponibles: se ocultan las vistas previas mientras haya conflictos de fechas o períodos. No representan cero horas.</p>
            <button type="button" className="subtle" onClick={() => setActiveTab('calculo')}>Ver conflictos y opciones de recuperación</button>
          </div>}
          <div className="legend">
            <div className="legend-group">
              <span className="legend-label">Sedes</span>
              <span className="branch-badge branch-badge-avenida">Avenida</span>
              <span className="branch-badge branch-badge-unicentro">Unicentro</span>
              <span className="branch-badge branch-badge-unico">Único</span>
            </div>
            <div className="legend-group">
              <span className="legend-label">Referencia</span>
              <span className="chip legend-chip chip-partido chip-active">Partido</span>
              <span className="chip legend-chip chip-normal chip-active">Normal</span>
              <span className="chip legend-chip chip-doblado chip-active">Doblado</span>
              <span className="chip legend-chip chip-descanso chip-active">Descanso</span>
            </div>
          </div>

          <div className="row">
            <button className="primary" onClick={fillDefaultsForPeriod}>
              Precargar defaults por sede en celdas vacías
            </button>
          </div>

          {scheduleNotice && <p role="status">{scheduleNotice}</p>}
          <p>Las franjas de las plantillas son provisionales y requieren confirmación.</p>
          {duplicates.length > 0 && <div role="alert"><p>Hay turnos duplicados. No edites esas celdas: exporta una copia local y contacta a soporte; no se borró ningún registro.</p><ul>{duplicates.map((group) => <li key={buildShiftKey(group[0].employeeId, group[0].payPeriodId, group[0].date)}>{group[0].employeeId} — {group[0].date} — IDs: {group.map((shift) => shift.id).join(', ')}</li>)}</ul></div>}
          {hasPendingBranch && <p role="status">Hay cambios de sede pendientes. Asigna un turno o cancela cada borrador antes de calcular.</p>}
          {reviewShifts.length > 0 && <div role="alert">
            <p>Hay {reviewShifts.length} turno(s) que requieren revisión antes de calcular. Abre la celda y usa Personalizar para definir los tramos reales.</p>
            {periodBoundaryReviewShifts.length > 0 && <ul>{periodBoundaryReviewShifts.map((shift) => <li key={shift.id}>
              {employees.find((employee) => employee.id === shift.employeeId)?.fullName ?? shift.employeeId} — {shift.date}: el intervalo {formatShiftRange(shift)} termina más allá del cierre del período ({selectedPeriod?.endDate}). Cálculo y exportación bloqueados; no se aplicó un reparto ni se modificó el turno.
            </li>)}</ul>}
          </div>}

          <div className="panel highlight grid brush-panel">
            <div className="brush-modes">
              <span className="brush-label">Modo asignación</span>
              {(['partido', 'normal', 'doblado', 'descanso'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className={`chip brush-btn chip-${kind} ${activeBrush === kind ? 'chip-active' : ''}`}
                  onClick={() => setActiveBrush((prev) => (prev === kind ? null : kind))}
                >
                  {fullShiftKindLabel(kind)}
                </button>
              ))}
              <button
                type="button"
                className={`chip brush-btn ${activeBrush === null ? 'chip-active-neutral' : ''}`}
                onClick={() => setActiveBrush(null)}
              >
                Sin modo
              </button>
            </div>
            <small className="muted">
              {activeBrush
                ? <>Modo <strong>{fullShiftKindLabel(activeBrush)}</strong> activo — toca cualquier día abajo para aplicarlo al instante.</>
                : '1. Elige un modo arriba para pintar varios días rápido, o usa "Sin modo" para editar celda por celda.'}
            </small>

            {sessionAssignments.length > 0 && (
              <div className="session-detail">
                <div className="row session-detail-header">
                  <strong>Detalle de la sesión</strong>
                  <button type="button" className="subtle" onClick={undoAllSession}>
                    Deshacer todo
                  </button>
                </div>
                <ul className="session-detail-list">
                  {sessionAssignments.map((assignment) => (
                    <li key={assignment.id}>
                      <span className={`chip chip-${assignment.kind} chip-active`}>
                        {shiftKindLabel(assignment.kind)}
                      </span>
                      <span>{assignment.employeeName}</span>
                      <span className="muted">{assignment.date}</span>
                      <button
                        type="button"
                        className="session-detail-undo"
                        onClick={() => undoAssignment(assignment)}
                        aria-label="Deshacer"
                        title="Deshacer esta asignación"
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="table-wrap quincena-table-wrap">
            <table className="quincena-table">
              <thead>
                <tr>
                  <th>Empleado</th>
                  {periodDates.map((date) => (
                    <th key={date}>{dayLabel(date)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {branches
                  .filter((branch) => (employeesByBranch.get(branch.id)?.length ?? 0) > 0)
                  .map((branch) => {
                    const isCollapsed = collapsedBranches.has(branch.id);
                    const branchEmployees = employeesByBranch.get(branch.id) ?? [];
                    const suffix = branchClassSuffix(branch.id);

                    return (
                      <Fragment key={branch.id}>
                        <tr className={`branch-header branch-header-${suffix}`}>
                          <td colSpan={1 + periodDates.length}>
                            <button
                              type="button"
                              className="branch-header-toggle"
                              aria-expanded={!isCollapsed}
                              onClick={() =>
                                setCollapsedBranches((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(branch.id)) {
                                    next.delete(branch.id);
                                  } else {
                                    next.add(branch.id);
                                  }
                                  return next;
                                })
                              }
                            >
                              <span className={`branch-badge branch-badge-${suffix}`}>{branch.name}</span>
                              <span className="branch-header-count">
                                {branchEmployees.length} empleado{branchEmployees.length === 1 ? '' : 's'}
                              </span>
                              <span className="branch-header-arrow">{isCollapsed ? '▸' : '▾'}</span>
                            </button>
                          </td>
                        </tr>
                        {!isCollapsed &&
                          branchEmployees.map((employee) => {
                            const isEmployeeCollapsed = collapsedEmployees.has(employee.id);
                            const assignedDaysCount = selectedPeriod
                              ? periodDates.filter((date) => {
                                  const s = shiftsByKey.get(buildShiftKey(employee.id, selectedPeriod.id, date));
                                  return Boolean(s && !isEmptyShift(s));
                                }).length
                              : 0;
                            return (
                            <tr key={employee.id} className={isEmployeeCollapsed ? 'quincena-row-collapsed' : ''}>
                              <td>
                                <div className="grid">
                                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                                    <strong>{employee.fullName}</strong>
                                    <button
                                      type="button"
                                      className="subtle employee-collapse-toggle"
                                      aria-expanded={!isEmployeeCollapsed}
                                      aria-label={isEmployeeCollapsed ? `Expandir quincena de ${employee.fullName}` : `Minimizar quincena de ${employee.fullName}`}
                                      onClick={() => toggleEmployeeCollapsed(employee.id)}
                                      title={isEmployeeCollapsed ? 'Mostrar días' : 'Minimizar días'}
                                    >
                                      <span>{isEmployeeCollapsed ? 'Expandir' : 'Minimizar'}</span>
                                      <span aria-hidden="true">{isEmployeeCollapsed ? '＋' : '−'}</span>
                                    </button>
                                  </div>
                                  {!employee.active && <small>Inactivo — visible para revisión de turnos</small>}
                                  <div className="row" style={{ gap: 6 }}>
                                    <span
                                      className={`branch-badge branch-badge-${branchClassSuffix(employee.branchId)}`}
                                    >
                                      {branchesMap.get(employee.branchId)?.name}
                                    </span>
                                    {employee.role && (
                                      <small className="muted">
                                        {employee.role === 'sala' ? 'Sala' : 'Domicilio'}
                                      </small>
                                    )}
                                    <small className="muted">básico {pesos(employee.baseMonthlySalary)}</small>
                                    {isEmployeeCollapsed && (
                                      <span className="badge">{assignedDaysCount}/{periodDates.length} días con asignación</span>
                                    )}
                                  </div>
                                </div>
                              </td>
                              {!isEmployeeCollapsed && periodDates.map((date) => {
                                const shift =
                                  selectedPeriod &&
                                  shiftsByKey.get(buildShiftKey(employee.id, selectedPeriod.id, date));
                                const cellKey = buildShiftKey(employee.id, selectedPeriod?.id ?? '', date);
                                if (duplicateKeys.has(cellKey)) {
                                  const group = duplicates.find((items) => buildShiftKey(items[0].employeeId, items[0].payPeriodId, items[0].date) === cellKey)!;
                                  return <td key={cellKey} data-label={dayLabel(date)} aria-label={`Turnos duplicados para ${employee.fullName}, ${date}`}><strong>Duplicado</strong><small> IDs: {group.map((item) => item.id).join(', ')}. Exporta copia local y contacta a soporte.</small></td>;
                                }
                                const effectiveBranchId = pendingBranches[cellKey] ?? getEffectiveBranchId(employee, shift || undefined);
                                const branch = branchesMap.get(effectiveBranchId);
                                const isSelectorOpen = openCell === cellKey;
                                const isCustomizing = customizingCells[cellKey] ?? false;
                                const activeKind = getAssignedShiftKind(shift || undefined, branch);
                                const availableTemplates = branch
                                  ? listTemplatesForDate(branch, date, employee.role)
                                  : [];
                                const concepts = formatConcepts(shift || undefined);
                                const conceptsUnavailable = Boolean(shift && periodIntegrityIssues.length > 0);

                                const handleChip = (kind: ShiftKind) => {
                                  if (shift && isShiftReviewNeeded(shift) && !isEmptyShift(shift)) {
                                    setScheduleNotice(`Revisa el turno de ${employee.fullName} (${date}) con Personalizar antes de reemplazarlo.`);
                                    return;
                                  }
                                  if (kind === 'descanso') {
                                    upsertShift(employee.id, date, {
                                      restDay: true,
                                      overrideBranchId: effectiveBranchId === employee.branchId ? undefined : effectiveBranchId,
                                      templateId: undefined,
                                      startTime: undefined,
                                      endTime: undefined,
                                      secondStart: undefined,
                                      secondEnd: undefined,
                                      breakMinutes: 0
                                    });
                                    setPendingBranches((prev) => { const next = { ...prev }; delete next[cellKey]; return next; });
                                    setOpenCell(null);
                                    setCustomizingCells((prev) => ({ ...prev, [cellKey]: false }));
                                    return;
                                  }
                                  const template = resolveTemplateForDate(branch, date, {
                                    role: employee.role,
                                    kind
                                  });
                                  if (template) {
                                    upsertShift(employee.id, date, { ...templateFields(template), overrideBranchId: effectiveBranchId === employee.branchId ? undefined : effectiveBranchId });
                                    setPendingBranches((prev) => { const next = { ...prev }; delete next[cellKey]; return next; });
                                    setOpenCell(null);
                                    setCustomizingCells((prev) => ({ ...prev, [cellKey]: false }));
                                  }
                                };

                                return (
                                  <td key={`${employee.id}-${date}`} data-label={dayLabel(date)} aria-label={`Horario de ${employee.fullName}, ${date}`}>
                                    <div
                                      className={`shift-cell cell-state-mode branch-cell-${branchClassSuffix(employee.branchId)}`}
                                    >
                                      <button
                                        type="button"
                                        className={
                                          activeKind
                                            ? `chip chip-${activeKind} chip-active chip-compact`
                                            : 'cell-placeholder'
                                        }
                                        onClick={() => {
                                          if (activeBrush) {
                                            applyBrush(employee, date);
                                            return;
                                          }
                                          setOpenCell((prev) => (prev === cellKey ? null : cellKey));
                                          setCustomizingCells((prev) => ({ ...prev, [cellKey]: false }));
                                        }}
                                        aria-label={
                                          shift && isShiftReviewNeeded(shift)
                                            ? `Revisar turno de ${employee.fullName}, ${date}`
                                            : activeKind
                                              ? `Turno ${shiftKindLabel(activeKind)} para ${employee.fullName}, ${date}`
                                              : `Asignar turno para ${employee.fullName}, ${date}`
                                        }
                                        aria-expanded={isSelectorOpen}
                                        title={formatShiftRange(shift || undefined)}
                                      >
                                        {shift && isShiftReviewNeeded(shift) ? 'Revisar' : activeKind ? shiftKindLabel(activeKind) : '—'}
                                      </button>
                                      {shift?.overrideBranchId && (
                                        <small className="override-indicator">
                                          🏢 {branchesMap.get(shift.overrideBranchId)?.name}
                                        </small>
                                      )}

                                      {isSelectorOpen && (
                                        <div className="mini-selector">
                                          <div className="chips mini-selector-options">
                                            {(['partido', 'normal', 'doblado'] as const).map((kind) => {
                                              const available = availableTemplates.some((t) => t.kind === kind);
                                              if (!available) return null;
                                              return (
                                                <button
                                                  key={kind}
                                                  type="button"
                                                  className={`chip chip-${kind} ${activeKind === kind ? 'chip-active' : ''}`}
                                                  onClick={() => handleChip(kind)}
                                                  aria-label={`${fullShiftKindLabel(kind)} para ${employee.fullName}, ${date}`}
                                                  title={availableTemplates.find((t) => t.kind === kind)?.label ?? kind}
                                                >
                                                  {fullShiftKindLabel(kind)}
                                                </button>
                                              );
                                            })}
                                            <button
                                              type="button"
                                              className={`chip chip-descanso ${activeKind === 'descanso' ? 'chip-active' : ''}`}
                                              onClick={() => handleChip('descanso')}
                                              aria-label={`Descanso para ${employee.fullName}, ${date}`}
                                            >
                                              Descanso
                                            </button>
                                          </div>

                                          {availableTemplates.length === 0 && <small>No hay plantilla para esta sede, rol y fecha. Revisa el rol o define tramos reales.</small>}
                                          {shift && isShiftReviewNeeded(shift) && <small className="review-warning">Turno pendiente de revisión: define los tramos reales en Personalizar.</small>}
                                          <button
                                            type="button"
                                            className="subtle personalize-btn"
                                            aria-label={`Personalizar turno de ${employee.fullName}, ${date}`}
                                            onClick={() =>
                                              setCustomizingCells((prev) => ({ ...prev, [cellKey]: !isCustomizing }))
                                            }
                                          >
                                            Personalizar
                                          </button>

                                          <small className="muted">Rango: {formatShiftRange(shift || undefined)}</small>
                                          {conceptsUnavailable && <small className="review-warning" role="status">Conceptos de nómina no disponibles: revisa la integridad del período.</small>}
                                          {concepts && <small className="muted">Conceptos: {concepts}</small>}

                                          <div className="override-menu">
                                            <span className="override-label">🏢 Cambiar sede</span>
                                            {pendingBranches[cellKey] && <><small>Sede seleccionada: {branch?.name}. El cambio se guarda al asignar un turno.</small><button type="button" className="subtle" aria-label={`Cancelar cambio de sede para ${employee.fullName}, ${date}`} onClick={() => { setPendingBranches((prev) => { const next = { ...prev }; delete next[cellKey]; return next; }); setCustomizingCells((prev) => ({ ...prev, [cellKey]: false })); }}>Cancelar cambio de sede</button></>}
                                            <div className="override-options">
                                              {branches.map((branchOption) => (
                                                <button
                                                  key={branchOption.id}
                                                  type="button"
                                                  className={effectiveBranchId === branchOption.id ? 'active' : ''}
                                                  aria-label={`Cambiar sede a ${branchOption.name} para ${employee.fullName}, ${date}`}
                                                  onClick={() => {
                                                    if (branchOption.id === effectiveBranchId) return;
                                                    if (shift && isShiftReviewNeeded(shift) && !isEmptyShift(shift)) {
                                                      setScheduleNotice(`Revisa el turno de ${employee.fullName} (${date}) antes de cambiar la sede.`);
                                                      return;
                                                    }
                                                    setCalculation(null);
                                                    setPendingBranches((prev) => ({ ...prev, [cellKey]: branchOption.id }));
                                                    setCustomizingCells((prev) => ({ ...prev, [cellKey]: false }));
                                                  }}
                                                >
                                                  {branchOption.name}
                                                </button>
                                              ))}
                                            </div>
                                          </div>

                                          {isCustomizing && (
                                            <ShiftEditor key={cellKey} shift={shift || undefined} requiresReview={Boolean(shift && isShiftReviewNeeded(shift))} onSave={(patch) => {
                                              upsertShift(employee.id, date, { ...patch, overrideBranchId: effectiveBranchId === employee.branchId ? undefined : effectiveBranchId });
                                              setPendingBranches((prev) => { const next = { ...prev }; delete next[cellKey]; return next; });
                                              setCustomizingCells((prev) => ({ ...prev, [cellKey]: false }));
                                              setOpenCell(null);
                                            }} />
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                );
                              })}
                            </tr>
                            );
                          })}
                      </Fragment>
                    );
                  })}
              </tbody>
            </table>
          </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'horarios' && (
        <WeeklyScheduleSummary
          employees={employees}
          schedules={allEmployeeWeekSchedules}
          branches={branches}
          shifts={shifts}
          week={selectedWeek}
        />
      )}

      {activeTab === 'calculo' && (
        <section className="panel grid">
          <h2>4. Cálculo</h2>
          <p className="payroll-legal-rate-note">La tarifa legal de referencia se muestra por fecha en el detalle. Los importes todavía usan los multiplicadores configurados del prototipo; no aplican automáticamente la tasa legal variable y no constituyen una liquidación validada.</p>
          {periodShifts.length === 0 && (
            <div className="message-alert message-alert-warning" role="status" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '0.75rem 1rem', background: '#FEF3C7', color: '#92400E', borderRadius: '8px', border: '1px solid #FCD34D', margin: '0.75rem 0' }}>
              <AlertTriangle size={20} />
              <div style={{ flex: 1 }}>
                <strong>No hay turnos registrados en este período ({selectedPeriod?.label})</strong>
                <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem' }}>
                  Para liquidar la nómina, primero debes programar turnos en la sección de <strong>Horarios</strong>.
                </p>
              </div>
              <button type="button" className="primary small" onClick={() => setActiveTab('horarios')}>
                Ir a Horarios →
              </button>
            </div>
          )}
          <div className="calculation-scope-grid">
            <section className="calculation-scope-card" aria-labelledby="calculation-period-title">
              <p className="scope-eyebrow">Cálculo de nómina</p>
              <h3 id="calculation-period-title">Período de pago</h3>
              <label className="calculation-period-field">
                Período de nómina a calcular
                <select
                  className="calculation-period-select"
                  aria-label="Período de nómina a calcular"
                  value={selectedPeriod?.id ?? ''}
                  onChange={(event) => {
                    setSelectedPeriodId(event.target.value);
                    setCalculation(null);
                  }}
                  disabled={periods.length === 0}
                >
                  {periods.map((period) => (
                    <option key={period.id} value={period.id}>
                      {period.label.includes(period.startDate) ? period.label : `${period.label} · ${period.startDate} — ${period.endDate}`}
                    </option>
                  ))}
                </select>
              </label>
              {selectedPeriod
                ? <p className="scope-date-range"><strong>{selectedPeriod.startDate} — {selectedPeriod.endDate}</strong><span>{selectedPeriod.label}</span></p>
                : <p className="muted">No hay períodos de nómina configurados.</p>}
              <small>La nómina se calcula para este período; no necesariamente coincide con la semana de horarios.</small>
            </section>

            <section className="calculation-scope-card calculation-week-card" aria-labelledby="calculation-week-title">
              <p className="scope-eyebrow">Revisión de programación</p>
              <h3 id="calculation-week-title">Semana de horarios</h3>
              <WeekNavigator
                weekStart={weekStartDate}
                onChange={setWeekStartDate}
                ariaLabel="Semana revisada en Cálculo"
              />
              <p className="weekly-hours-note">Horas programadas brutas de lunes a domingo. No son horas trabajadas ni pagadas y no descuentan pausas.</p>
              <div className="table-wrap week-calculation-table-wrap">
                <table>
                  <thead>
                    <tr><th>Empleado</th><th>Sede</th><th>Horas programadas</th><th>Estado</th></tr>
                  </thead>
                  <tbody>
                    {allEmployeeWeekSchedules.map((schedule) => (
                      <tr key={schedule.employee.id}>
                        <td>{schedule.employee.fullName}{!schedule.employee.active ? ' · Inactivo' : ''}</td>
                        <td>{branchesMap.get(schedule.employee.branchId)?.name ?? '—'}</td>
                        <td>{formatScheduledMinutes(schedule.calculation.assignedMinutes)}</td>
                        <td>
                          {schedule.issues.length > 0 || schedule.calculation.coverageStatus !== 'confirmed'
                            ? 'Incompleta / revisar'
                            : 'Completa'}
                        </td>
                      </tr>
                    ))}
                    {allEmployeeWeekSchedules.length === 0 && <tr><td colSpan={4}>No hay empleados configurados.</td></tr>}
                  </tbody>
                </table>
              </div>
              <small>La semana es la misma que se muestra en Horarios. Cambiarla no cambia el período de nómina.</small>
            </section>
          </div>
          {hasPendingBranch && <p role="alert">Hay cambios de sede pendientes. Vuelve a Horarios para asignar el turno o cancelar el cambio; después calcula nuevamente.</p>}
          {periodIntegrityIssues.length > 0 && <div role="alert">
            <p>No se puede calcular ni exportar porque hay inconsistencias entre los períodos y las fechas de los turnos:</p>
            <ul>{periodIntegrityIssues.map((issue, index) => {
              const shiftRecovery = getShiftIssueRecovery(issue);
              const backupOnlyIssue = Boolean(shiftRecovery?.backupOnly);
              const relatedPeriodIds = backupOnlyIssue ? [] : [issue.periodId, issue.relatedPeriodId];

              return <li key={`${issue.code}-${issue.periodId ?? ''}-${issue.shiftId ?? ''}-${index}`}>
                <p>{issue.message}</p>
                {shiftRecovery?.canNavigate && <button type="button" className="subtle" onClick={() => openIntegrityWeek(issue.date!, shiftRecovery.storedPeriodId!, shiftRecovery.employeeId!)}>
                  Ver turno {issue.shiftId} del {issue.date} en Horarios
                </button>}
                {backupOnlyIssue && <p role="note">{shiftRecovery?.backupMessage}</p>}
                {relatedPeriodIds.filter((id, idIndex, ids): id is string => Boolean(id) && ids.indexOf(id) === idIndex).map((id) => (
                  periods.filter((period) => period.id === id).length === 1 && <button key={id} type="button" className="subtle" onClick={() => openIntegrityPeriod(id)}>Ver período {id} en Dashboard</button>
                ))}
              </li>;
            })}</ul>
            <p>Horarios permite revisar y editar tramos o sede, pero no cambiar la fecha ni el payPeriodId guardados. Dashboard permite seleccionar o crear períodos, pero no editar ni eliminar los existentes. No se reasignó ni modificó ningún dato; estas vistas no reparan por sí solas el conflicto.</p>
            <p>Para restaurar datos guardados, usá solo una copia JSON anterior al conflicto que sepas que es válida. En Configuración, seleccioná el archivo, revisá la vista previa y confirmá solo si querés reemplazar los seis valores locales. Si no tenés una copia válida anterior, la aplicación no ofrece una reparación segura para este conflicto; cancelar la restauración no modifica datos.</p>
            <div className="row">
              {!hasBackupOnlyShiftRecovery && <button type="button" className="subtle" onClick={() => setActiveTab('dashboard')}>Abrir Dashboard y períodos</button>}
              <button type="button" className="subtle" onClick={() => setActiveTab('configuracion')}>Abrir Configuración y copias locales</button>
            </div>
          </div>}
          {duplicates.length > 0 && <div role="alert"><p>Hay turnos duplicados. Exporta una copia local y contacta a soporte; no se borró ningún registro.</p><ul>{duplicates.map((group) => <li key={buildShiftKey(group[0].employeeId, group[0].payPeriodId, group[0].date)}>{group[0].employeeId} — {group[0].date} — IDs: {group.map((shift) => shift.id).join(', ')}</li>)}</ul></div>}
          {reviewShifts.length > 0 && <div role="alert"><p>Hay turnos pendientes de revisión. No se puede calcular ni exportar hasta definir sus tramos reales en Horarios → Personalizar:</p><ul>{reviewShifts.map((shift) => <li key={shift.id}>
            {employees.find((employee) => employee.id === shift.employeeId)?.fullName ?? shift.employeeId} — {shift.date}
            {endsBeyondSelectedPeriod(shift) && <> — El intervalo {formatShiftRange(shift)} termina más allá del cierre del período ({selectedPeriod?.endDate}); cálculo y exportación bloqueados. No se aplicó un reparto ni se modificó el turno.</>}
          </li>)}</ul><p>Si un turno no aparece en Horarios, revisa los filtros, las fechas y el período seleccionado; no borres el registro. Si necesitas recuperar datos guardados, usa solo una copia local anterior que sepas válida desde Configuración.</p></div>}
          <div className="row">
            <button className="primary" onClick={runCalculation} disabled={calculationBlocked}>
              Calcular
            </button>
            <button className="subtle" onClick={exportExcel} disabled={!calculationResult}>
              Exportar a Excel (.xlsx)
            </button>
          </div>

          {!calculationResult && (
            <small className="muted">
              Ejecuta “Calcular” para generar detalle diario, resumen y liquidación de horas extras.
            </small>
          )}

          {calculationResult && (
            <>
              {/* Consolidado por sede */}
              <div className="panel grid payroll-branch-summary" style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', padding: '1rem', borderRadius: '8px' }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ margin: 0 }}>Consolidado de Nómina Quincenal por Sede</h3>
                  <span className="badge" style={{ background: '#FEF3C7', color: '#92400E', fontWeight: 600 }}>
                    Total Devengado Quincena: {pesos(calculationSummaryByBranch.reduce((acc, b) => acc + b.totalDevengado, 0))}
                  </span>
                </div>
                <div className="table-wrap">
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th>Sede</th>
                        <th>Colaboradores</th>
                        <th>Horas Totales</th>
                        <th>Recargos y Extras</th>
                        <th>Total Devengado</th>
                        <th>Deduc. Seg. Social (8%)</th>
                        <th>Neto a Pagar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calculationSummaryByBranch.map((b) => (
                        <tr key={b.branch.id}>
                          <td><strong>{b.branch.name}</strong></td>
                          <td>{b.employeeCount}</td>
                          <td>{b.totalHours} h</td>
                          <td>{pesos(b.totalExtras)}</td>
                          <td><strong>{pesos(b.totalDevengado)}</strong></td>
                          <td style={{ color: '#DC2626' }}>- {pesos(b.totalDeductions)}</td>
                          <td style={{ color: '#059669' }}><strong>{pesos(b.totalNeto)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <h3>Detalle diario por turno</h3>
              <div className="table-wrap payroll-detail-table-wrap">
                <table className="payroll-detail-table">
                  <thead>
                    <tr>
                      <th>Empleado</th>
                      <th>Fecha</th>
                      <th>Día especial / referencia</th>
                      <th>Sede</th>
                      <th>Turno</th>
                      <th>ORD</th>
                      <th>RN</th>
                      <th>HED</th>
                      <th>HEN</th>
                      <th>Dom. Diurno</th>
                      <th>Dom. Noct.</th>
                      <th>RN Dom.</th>
                      <th>HED Dom.</th>
                      <th>HEN Dom.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calculationResult.dayBreakdowns.map((item) => (
                      <tr key={buildShiftKey(item.employeeId, item.shift.payPeriodId, item.date)}>
                        <td><strong>{item.employeeName}</strong></td>
                        <td className="nowrap">{item.date}</td>
                        <td>{item.breakdown.workdayRateReference ?? '—'}</td>
                        <td className="nowrap">{branchesMap.get(item.shift.overrideBranchId ?? employees.find((employee) => employee.id === item.employeeId)?.branchId ?? '')?.name ?? '—'}</td>
                        <td className="nowrap">{formatShiftRange(item.shift)}</td>
                        <td className="num">{fixed2(item.breakdown.ordHours)}</td>
                        <td className="num">{fixed2(item.breakdown.rnHours)}</td>
                        <td className="num">{fixed2(item.breakdown.hedHours)}</td>
                        <td className="num">{fixed2(item.breakdown.henHours)}</td>
                        <td className="num">{fixed2(item.breakdown.dom08Hours)}</td>
                        <td className="num">{fixed2(item.breakdown.dom18Hours)}</td>
                        <td className="num">{fixed2(item.breakdown.rnDomHours)}</td>
                        <td className="num">{fixed2(item.breakdown.hedDomHours)}</td>
                        <td className="num">{fixed2(item.breakdown.henDomHours)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3>Resumen de horas por colaborador</h3>
              <div className="table-wrap">
                <table className="compact-table">
                  <thead>
                    <tr>
                      <th>Empleado</th>
                      {HOURS_COLUMNS.map((key) => (
                        <th key={key}>{LABEL_BY_KEY[key]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {calculationResult.summaries.map((summary) => (
                      <tr key={summary.employeeId}>
                        <td><strong>{summary.employeeName}</strong></td>
                        {HOURS_COLUMNS.map((key) => (
                          <td className="num" key={key}>{fixed2(summary.totals[key])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3>Liquidación quincenal y desprendibles</h3>
              {calculationResult.summaries.map((summary) => (
                <div key={`liq-${summary.employeeId}`} className="panel grid">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <strong>{summary.employeeName}</strong>
                    <span className="badge">VrHoraBase: {pesos(summary.vrHoraBase)}</span>
                  </div>
                  <div className="table-wrap">
                    <table className="compact-table payroll-slip-table">
                      <thead>
                        <tr>
                          <th>Tipo</th>
                          <th>Can.</th>
                          <th>Vr Hora</th>
                          <th>Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {HOURS_COLUMNS.filter((key) => key !== 'ORD').map((key) => {
                          const qty = summary.totals[key];
                          return (
                            <tr key={key} className={qty === 0 ? 'row-muted-zero' : ''}>
                              <td>{LABEL_BY_KEY[key]}</td>
                              <td className="num">{fixed2(qty)}</td>
                              <td className="num">{pesos(summary.vrHoraBase)}</td>
                              <td className="num">{pesos(summary.subtotals[key])}</td>
                            </tr>
                          );
                        })}
                        <tr>
                          <td><strong>TOTAL HORAS EXTRAS</strong></td>
                          <td colSpan={2}></td>
                          <td className="num"><strong>{pesos(summary.totalExtras)}</strong></td>
                        </tr>
                        <tr>
                          <td>AJUSTE AL CIEN</td>
                          <td colSpan={2}></td>
                          <td>
                            <input
                              type="number"
                              className="compact-adjustment-input"
                              value={periodAdjustments[summary.employeeId] ?? 0}
                              onChange={(event) =>
                                updateAdjustment(summary.employeeId, Number(event.target.value))
                              }
                            />
                          </td>
                        </tr>
                        <tr>
                          <td><strong>TOTAL</strong></td>
                          <td colSpan={2}></td>
                          <td className="num">
                            <strong>
                              {pesos(
                                summary.totalExtras +
                                  (periodAdjustments[summary.employeeId] ?? summary.adjustment)
                              )}
                            </strong>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {(() => {
                    const baseMonthly = summary.baseMonthlySalary;
                    const baseQuincenal = baseMonthly / 2;
                    const smlmvVal = settings.smlmv ?? 1423500;
                    const auxTransporte = baseMonthly <= 2 * smlmvVal ? (settings.transportAllowance ?? 162000) / 2 : 0;
                    const adj = periodAdjustments[summary.employeeId] ?? summary.adjustment;
                    const devengado = baseQuincenal + auxTransporte + summary.totalExtras + adj;
                    const ibc = baseQuincenal + summary.totalExtras;
                    const salud4 = ibc * 0.04;
                    const pension4 = ibc * 0.04;
                    const deducciones = salud4 + pension4;
                    const neto = devengado - deducciones;

                    return (
                      <div className="payroll-legal-slip" style={{ marginTop: '1rem', padding: '1rem', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <h4 style={{ margin: '0 0 0.5rem 0', color: '#1E293B' }}>Desprendible de Nómina Legal (Quincena) — {summary.employeeName}</h4>
                        <div className="grid grid-2" style={{ gap: '0.75rem', fontSize: '0.88rem' }}>
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                              <span>Sueldo Básico Quincenal (50% de {pesos(baseMonthly)}):</span>
                              <strong>{pesos(baseQuincenal)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                              <span>Auxilio de Transporte Quincenal:</span>
                              <strong>{auxTransporte > 0 ? pesos(auxTransporte) : '$0 (supera 2 SMLMV)'}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                              <span>Recargos y Horas Extras:</span>
                              <strong>{pesos(summary.totalExtras)}</strong>
                            </div>
                            {adj !== 0 && (
                              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                                <span>Ajuste al Cien:</span>
                                <strong>{pesos(adj)}</strong>
                              </div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderTop: '1px solid #CBD5E1', marginTop: '4px' }}>
                              <strong>Total Devengado Quincenal:</strong>
                              <strong style={{ color: '#1E293B' }}>{pesos(devengado)}</strong>
                            </div>
                          </div>

                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: '#DC2626' }}>
                              <span>Deducción Salud (4% de IBC {pesos(ibc)}):</span>
                              <span>- {pesos(salud4)}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: '#DC2626' }}>
                              <span>Deducción Pensión (4% de IBC {pesos(ibc)}):</span>
                              <span>- {pesos(pension4)}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: '#DC2626' }}>
                              <span>Total Deducciones de Ley (8%):</span>
                              <strong>- {pesos(deducciones)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 8px', background: '#ECFDF5', borderRadius: '6px', border: '1px solid #A7F3D0', marginTop: '6px' }}>
                              <strong style={{ color: '#065F46' }}>Neto a Pagar en Quincena:</strong>
                              <strong style={{ color: '#065F46', fontSize: '1.05rem' }}>{pesos(neto)}</strong>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ))}

              {/* Glosario de Nómina Colombiana */}
              <div className="panel grid payroll-glossary" style={{ marginTop: '1.5rem', background: '#F8FAFC', border: '1px solid #E2E8F0', padding: '1rem', borderRadius: '8px' }}>
                <h4 style={{ margin: '0 0 0.5rem 0' }}>Glosario de Conceptos de Nómina Colombiana</h4>
                <div className="grid grid-2" style={{ fontSize: '0.83rem', gap: '0.5rem' }}>
                  <div><strong>ORD:</strong> Horas ordinarias diurnas dentro de la jornada legal (sin recargo adicional).</div>
                  <div><strong>RN (+35%):</strong> Recargo nocturno ordinario laborado entre 7:00 p.m. y 6:00 a.m.</div>
                  <div><strong>HED (+25%):</strong> Hora extra diurna laborada después de cumplir la jornada ordinaria.</div>
                  <div><strong>HEN (+75%):</strong> Hora extra nocturna laborada después de jornada en franja nocturna.</div>
                  <div><strong>DOMIN. DIURNO (+80%):</strong> Trabajo dominical o festivo diurno (Ley 2101 / reforma laboral).</div>
                  <div><strong>DOMIN. NOCTURNO (+180%):</strong> Trabajo dominical en franja nocturna.</div>
                  <div><strong>RN DOMIN (+115%):</strong> Recargo nocturno en domingo o día festivo.</div>
                  <div><strong>HED DOMIN (+205%):</strong> Hora extra diurna en domingo o día festivo.</div>
                  <div><strong>HEN DOMIN (+255%):</strong> Hora extra nocturna en domingo o día festivo.</div>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {activeTab === 'configuracion' && (
        <section className="panel grid">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h2>5. Configuración</h2>
            <div className="badge-saved">
              <CheckCircle2 size={15} color="#059669" />
              <span>Guardado automático activo</span>
            </div>
          </div>

          <LocalBackup {...backupCallbacks} />
          <div className="grid grid-2">
            <label>
              Inicio nocturno
              <input
                type="time"
                value={settings.nocturnalStart}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, nocturnalStart: event.target.value }))
                }
              />
            </label>
            <label>
              Fin nocturno
              <input
                type="time"
                value={settings.nocturnalEnd}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, nocturnalEnd: event.target.value }))
                }
              />
            </label>
            <label>
              Horas ordinarias/día
              <input
                type="number"
                min={1}
                value={settings.dailyOrdinaryHours}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    dailyOrdinaryHours: Number(event.target.value)
                  }))
                }
              />
            </label>
            <label>
              Horas base mensual
              <input
                type="number"
                min={1}
                value={settings.monthlyHoursBase}
                onChange={(event) =>
                  setSettings((prev) => ({
                    ...prev,
                    monthlyHoursBase: Number(event.target.value)
                  }))
                }
              />
            </label>
            <label>
              SMLMV (Salario Mínimo Legal Mensual Vigente)
              <input
                type="number"
                min={0}
                value={settings.smlmv ?? 1423500}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, smlmv: Number(event.target.value) }))
                }
              />
              <small className="muted">Tope legal para auxilio de transporte (hasta 2 SMLMV).</small>
            </label>
            <label>
              Auxilio de Transporte Mensual
              <input
                type="number"
                min={0}
                value={settings.transportAllowance ?? 162000}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, transportAllowance: Number(event.target.value) }))
                }
              />
              <small className="muted">Se liquida el 50% en cada quincena a quienes devengan hasta 2 SMLMV.</small>
            </label>
            <label>
              PIN maestro de Administrador
              <input
                type="password"
                maxLength={8}
                value={settings.adminPin ?? '1234'}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, adminPin: event.target.value }))
                }
              />
              <small className="muted">PIN de seguridad para ingresar al panel de gestión.</small>
            </label>
          </div>

          <h4>Multiplicadores de Recargos y Horas Extras (Legislación Colombiana)</h4>
          <div className="grid grid-2">
            {Object.entries(settings.multipliers).map(([key, value]) => (
              <label key={key}>
                <span>{key} — <small className="muted">{MULTIPLIER_DESCRIPTIONS[key] ?? ''}</small></span>
                <input
                  type="number"
                  step="0.01"
                  value={value}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      multipliers: {
                        ...prev.multipliers,
                        [key]: Number(event.target.value)
                      }
                    }))
                  }
                />
              </label>
            ))}
          </div>

          <div style={{ marginTop: '2rem', padding: '1rem', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <strong>Seguridad y Acceso de Administrador</strong>
              <p className="muted small" style={{ margin: 0 }}>Bloquea la sesión de administrador para volver al modo consulta o portal de colaboradores.</p>
            </div>
            <button
              type="button"
              className="subtle btn-lock-admin"
              onClick={() => {
                sessionStorage.removeItem('qbano_admin_unlocked');
                setViewMode('login');
              }}
            >
              <Lock size={16} /> Bloquear sesión de Administrador
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

export default App;
