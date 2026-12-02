import { useEffect, useState } from 'react';
import type { Branch, PayPeriod, Shift } from '../types/payroll';
import { getMissingQuincenasForDates, getScheduleWeekDates, type EmployeeWeekSchedule } from '../lib/scheduleWeek';
import { exportWeeklySchedule } from '../lib/exportWeeklySchedule';
import { EmployeeWeekCard, type EmployeeWeekActions } from './EmployeeWeekCard';

function branchSuffix(branchId: string): string {
  if (branchId === 'branch-avenida') return 'avenida';
  if (branchId === 'branch-unicentro') return 'unicentro';
  if (branchId === 'branch-unico') return 'unico';
  return 'unknown';
}

export function WeekSchedule({
  schedules,
  branches,
  periods,
  shifts,
  week,
  branchFilter,
  collapsedBranches,
  onToggleBranch,
  collapsedEmployees,
  onToggleEmployee,
  onSetEmployeesCollapsed,
  openCell,
  customizingCells,
  pendingBranches,
  actions
}: {
  schedules: readonly EmployeeWeekSchedule[];
  branches: readonly Branch[];
  periods: readonly PayPeriod[];
  shifts: readonly Shift[];
  week: { startDate: string; endDateExclusive: string };
  branchFilter: string;
  collapsedBranches: ReadonlySet<string>;
  onToggleBranch: (branchId: string) => void;
  collapsedEmployees?: ReadonlySet<string>;
  onToggleEmployee?: (employeeId: string) => void;
  onSetEmployeesCollapsed?: (employeeIds: string[], collapse: boolean) => void;
  openCell: string | null;
  customizingCells: Readonly<Record<string, boolean>>;
  pendingBranches: Readonly<Record<string, string>>;
  actions: EmployeeWeekActions;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const incomplete = schedules.filter((item) => item.calculation.coverageStatus !== 'confirmed').length;
  const needingReview = schedules.filter((item) => item.issues.some((issue) =>
    issue.code !== 'unassigned_day_state' && issue.code !== 'missing_day_state'
  )).length;
  const weekDates = getScheduleWeekDates(week);
  const missingQuincenas = getMissingQuincenasForDates(weekDates, periods);
  const visibleEmployeeIds = schedules.map((item) => item.employee.id);
  const allVisibleCollapsed = visibleEmployeeIds.length > 0 &&
    Boolean(collapsedEmployees) &&
    visibleEmployeeIds.every((id) => collapsedEmployees!.has(id));

  useEffect(() => {
    setExportStatus(null);
  }, [week.startDate, week.endDateExclusive, branchFilter, schedules]);

  const exportWeek = async () => {
    if (exporting) return;
    setExporting(true);
    setExportStatus(null);
    try {
      await exportWeeklySchedule({ week, schedules, branches, periods, shifts, branchFilter });
      setExportStatus({
        kind: 'success',
        message: 'Se solicitó la descarga del borrador semanal. Revisa la descarga en tu navegador.'
      });
    } catch {
      setExportStatus({
        kind: 'error',
        message: 'No se pudo exportar el horario semanal. Revisa el navegador y vuelve a intentar.'
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="week-schedule">
      <div className="week-schedule-status" role="status" aria-live="polite">
        <strong>{schedules.length === 0
          ? 'No hay empleados para mostrar'
          : incomplete === 0
            ? 'Cobertura semanal confirmada'
            : `Cobertura incompleta en ${incomplete} empleado(s)`}</strong>
        {needingReview > 0 && <span>{needingReview} empleado(s) tienen datos que requieren revisión.</span>}
        <small>Las horas asignadas son una suma de tramos programados; no son horas trabajadas ni pagadas.</small>
        <div className="week-schedule-export-actions">
          {onSetEmployeesCollapsed && schedules.length > 0 && (
            <button
              className="subtle week-collapse-all-button"
              type="button"
              onClick={() => onSetEmployeesCollapsed(visibleEmployeeIds, !allVisibleCollapsed)}
            >
              {allVisibleCollapsed ? 'Expandir empleados' : 'Minimizar empleados'}
            </button>
          )}
          <button
            className="subtle week-schedule-export-button"
            type="button"
            aria-label="Exportar horario semanal a Excel"
            onClick={() => void exportWeek()}
            disabled={exporting}
          >
            {exporting ? 'Preparando archivo…' : 'Exportar semana (.xlsx)'}
          </button>
        </div>
      </div>
      {missingQuincenas.length > 0 && (
        <aside className="week-missing-periods-banner" role="alert">
          <div className="banner-content">
            <div className="banner-icon" aria-hidden="true">⚠️</div>
            <div className="banner-text">
              <h4>Esta semana requiere períodos de pago para habilitar turnos</h4>
              <p>
                En la nómina, cada turno debe pertenecer a una quincena (1–15 o 16–fin de mes) para calcular horas y recargos.
                Sin período no se pueden guardar turnos en los días de esta semana.
              </p>
              <div className="missing-chips">
                <span>Quincenas necesarias:</span>
                {missingQuincenas.map((period) => (
                  <span key={period.id} className="chip chip-period">
                    {period.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
          {actions.onEnableMissingQuincenas && (
            <button
              type="button"
              className="primary btn-enable-quincenas"
              onClick={() => actions.onEnableMissingQuincenas?.(missingQuincenas)}
            >
              ⚡ Habilitar quincenas de esta semana ({missingQuincenas.length})
            </button>
          )}
        </aside>
      )}
      {exportStatus && (
        <p className={`week-schedule-export-status ${exportStatus.kind}`} role={exportStatus.kind === 'error' ? 'alert' : 'status'}>
          {exportStatus.message}
        </p>
      )}

      {schedules.length === 0 && <p className="muted">No hay empleados para mostrar con este filtro.</p>}

      {branches.map((branch) => {
        const branchSchedules = schedules.filter((item) => item.employee.branchId === branch.id);
        if (branchSchedules.length === 0) return null;
        const collapsed = collapsedBranches.has(branch.id);
        const panelId = `week-branch-${branch.id}`;
        return (
          <section className={`week-branch-group week-branch-${branchSuffix(branch.id)}`} key={branch.id}>
            <h3>
              <button
                type="button"
                className="week-branch-toggle"
                aria-expanded={!collapsed}
                aria-controls={panelId}
                onClick={() => onToggleBranch(branch.id)}
              >
                <span className={`branch-badge branch-badge-${branchSuffix(branch.id)}`}>{branch.name}</span>
                <span>{branchSchedules.length} empleado{branchSchedules.length === 1 ? '' : 's'}</span>
                <span aria-hidden="true">{collapsed ? '＋' : '−'}</span>
              </button>
            </h3>
            {!collapsed && (
              <div className="week-branch-employees" id={panelId}>
                {branchSchedules.map((schedule) => (
                  <EmployeeWeekCard
                    key={schedule.employee.id}
                    schedule={schedule}
                    branches={branches}
                    openCell={openCell}
                    customizingCells={customizingCells}
                    pendingBranches={pendingBranches}
                    collapsed={Boolean(collapsedEmployees?.has(schedule.employee.id))}
                    onToggleCollapse={onToggleEmployee ? () => onToggleEmployee(schedule.employee.id) : undefined}
                    actions={actions}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {schedules.some((item) => !branches.some((branch) => branch.id === item.employee.branchId)) && (
        <section className="week-branch-group week-branch-unknown">
          <h3>
            <button
              type="button"
              className="week-branch-toggle"
              aria-expanded={!collapsedBranches.has('unknown-branch')}
              aria-controls="week-branch-unknown"
              onClick={() => onToggleBranch('unknown-branch')}
            >
              <span className="branch-badge">Sede no disponible</span>
              <span>Empleados con sede por revisar</span>
              <span aria-hidden="true">{collapsedBranches.has('unknown-branch') ? '＋' : '−'}</span>
            </button>
          </h3>
          {!collapsedBranches.has('unknown-branch') && (
            <div className="week-branch-employees" id="week-branch-unknown">
              {schedules.filter((item) => !branches.some((branch) => branch.id === item.employee.branchId)).map((schedule) => (
                <EmployeeWeekCard
                  key={schedule.employee.id}
                  schedule={schedule}
                  branches={branches}
                  openCell={openCell}
                  customizingCells={customizingCells}
                  pendingBranches={pendingBranches}
                  collapsed={Boolean(collapsedEmployees?.has(schedule.employee.id))}
                  onToggleCollapse={onToggleEmployee ? () => onToggleEmployee(schedule.employee.id) : undefined}
                  actions={actions}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
