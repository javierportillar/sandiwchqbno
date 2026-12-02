import { useEffect, useState } from 'react';
import type { Branch, Employee, PayPeriod, ScheduledShiftKind, Shift, ShiftTemplate } from '../types/payroll';
import type { EmployeeWeekDay, EmployeeWeekSchedule } from '../lib/scheduleWeek';
import { addDaysToDate, buildScheduleCellKey } from '../lib/scheduleWeek';
import { buildWeeklyLoadPlan, isProtectedWeeklyLoadSkip, type WeeklyLoadPlan } from '../lib/weeklyBulkLoad';
import { WeekDayAssignment } from './WeekDayAssignment';

export interface EmployeeWeekActions {
  onToggleDay: (employee: Employee, day: EmployeeWeekDay, cellKey: string) => void;
  onChangeBranch: (employee: Employee, day: EmployeeWeekDay, cellKey: string, branchId: string) => void;
  onCancelBranch: (employee: Employee, day: EmployeeWeekDay, cellKey: string) => void;
  onAssignTemplate: (employee: Employee, day: EmployeeWeekDay, branchId: string, template: ShiftTemplate) => void;
  onAssignDayOff: (employee: Employee, day: EmployeeWeekDay, branchId: string) => void;
  onToggleCustom: (employee: Employee, day: EmployeeWeekDay, cellKey: string) => void;
  onSaveCustom: (employee: Employee, day: EmployeeWeekDay, branchId: string, patch: Partial<Shift>) => void;
  onApplyWeeklyLoad: (employee: Employee, plan: WeeklyLoadPlan) => void;
  onEnableMissingQuincenas?: (periods?: PayPeriod[]) => void;
}

function formatAssignedHours(minutes: number): string {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

function issueLabel(code: string): string {
  const labels: Record<string, string> = {
    invalid_shift_date: 'Hay un turno con fecha inválida.',
    invalid_time: 'Hay una hora inválida en un turno.',
    partial_interval: 'Hay un tramo incompleto.',
    ambiguous_zero_length_interval: 'Hay un tramo de duración ambigua.',
    invalid_break_minutes: 'Hay un descanso registrado con formato inválido.',
    break_not_deducted: 'Existe un descuento legacy; las horas asignadas no descuentan pausas y requiere revisión.',
    rest_day_with_intervals: 'Un día libre conserva tramos horarios y requiere revisión.',
    duplicate_shift: 'Hay turnos duplicados para el mismo día.',
    duplicate_shift_conflict: 'Los turnos duplicados tienen datos distintos.',
    overlapping_intervals: 'Hay tramos que se superponen; F3 cuenta la unión una sola vez.',
    period_missing: 'Falta un período de pago para una fecha de esta semana.',
    period_overlap: 'Hay períodos de pago superpuestos; las fechas afectadas no se pueden asignar.',
    period_mismatch: 'Hay un turno asociado a un período distinto al que corresponde por fecha.',
    shift_review: 'Hay turnos legacy o límites de período que requieren revisión.'
  };
  return labels[code] ?? 'Hay un dato de horario que requiere revisión.';
}

const SCHEDULED_KINDS: ScheduledShiftKind[] = ['normal', 'partido', 'doblado'];
const KIND_LABEL: Record<ScheduledShiftKind, string> = {
  normal: 'Normal',
  partido: 'Partido',
  doblado: 'Doblado'
};

const SKIP_LABEL: Record<WeeklyLoadPlan['skipped'][number]['reason'], string> = {
  'existing-assignment': 'Ya tiene un turno; se conserva.',
  'pending-branch': 'Tiene un cambio de sede pendiente.',
  'period-missing': 'No hay período de pago para esa fecha.',
  'period-overlap': 'Hay períodos de pago superpuestos.',
  'period-mismatch': 'El turno guardado no coincide con el período de la fecha.',
  duplicate: 'Hay turnos duplicados que requieren revisión.',
  review: 'El turno existente requiere revisión.',
  'day-off-preserved': 'Día libre explícito; se conserva sin cambios.',
  'branch-unavailable': 'La sede elegida no está disponible.',
  'template-unavailable': 'No hay una plantilla compatible para ese día, sede y rol.'
};

function formatTemplateRange(template: ShiftTemplate): string {
  const first = `${template.startTime}–${template.endTime}`;
  return template.secondStart && template.secondEnd
    ? `${first} · ${template.secondStart}–${template.secondEnd}`
    : first;
}

function formatShiftRange(shift: Shift): string {
  const first = shift.startTime && shift.endTime ? `${shift.startTime}–${shift.endTime}` : 'Turno asignado';
  return shift.secondStart && shift.secondEnd ? `${first} · ${shift.secondStart}–${shift.secondEnd}` : first;
}

function formatBranchName(branches: readonly Branch[], branchId: string): string {
  return branches.find((branch) => branch.id === branchId)?.name ?? 'Sede no disponible';
}

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC'
  }).format(new Date(`${date}T12:00:00Z`));
}

export function EmployeeWeekCard({
  schedule,
  branches,
  openCell,
  customizingCells,
  pendingBranches,
  collapsed = false,
  onToggleCollapse,
  actions
}: {
  schedule: EmployeeWeekSchedule;
  branches: readonly Branch[];
  openCell: string | null;
  customizingCells: Readonly<Record<string, boolean>>;
  pendingBranches: Readonly<Record<string, string>>;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  actions: EmployeeWeekActions;
}) {
  const { employee, days, calculation } = schedule;
  const employeeBranch = branches.find((branch) => branch.id === employee.branchId);
  const reviewIssues = schedule.issues.filter((item) =>
    item.code !== 'unassigned_day_state' &&
    item.code !== 'missing_day_state' &&
    !(actions.onEnableMissingQuincenas && item.code === 'period_missing')
  );
  const warningCount = reviewIssues.length;
  const coverageLabel = calculation.coverageStatus === 'confirmed' ? 'Cobertura confirmada' : 'Cobertura incompleta';
  const [loadKind, setLoadKind] = useState<ScheduledShiftKind | ''>(employee.habitualShiftKind ?? '');
  const [loadBranchId, setLoadBranchId] = useState(employee.branchId);
  const [restDayWeekday, setRestDayWeekday] = useState<number | ''>('');
  const [loadPreview, setLoadPreview] = useState<WeeklyLoadPlan | null>(null);

  useEffect(() => {
    setLoadKind(employee.habitualShiftKind ?? '');
    setLoadBranchId(employee.branchId);
    setLoadPreview(null);
  }, [schedule, employee.habitualShiftKind, employee.branchId, branches, pendingBranches]);

  const buildCurrentPlan = (): WeeklyLoadPlan | null => {
    if (!loadKind) return null;
    return buildWeeklyLoadPlan({
      schedule,
      branches,
      kind: loadKind,
      branchId: loadBranchId,
      pendingBranches,
      restDayWeekday: restDayWeekday === '' ? undefined : restDayWeekday
    });
  };

  const reviewWeeklyLoad = () => {
    const plan = buildCurrentPlan();
    if (plan) setLoadPreview(plan);
  };

  const applyWeeklyLoadDirect = () => {
    const plan = buildCurrentPlan();
    if (!plan) return;
    actions.onApplyWeeklyLoad(employee, plan);
    setLoadPreview(null);
  };

  const replacementCount = (loadPreview?.assignments.filter((item) => item.replaces).length ?? 0) +
    (loadPreview?.restDayAssignments?.filter((item) => item.replaces).length ?? 0);
  const totalPreviewChanges = (loadPreview?.assignments.length ?? 0) + (loadPreview?.restDayAssignments?.length ?? 0);
  const newAssignmentCount = totalPreviewChanges - replacementCount;
  const protectedCount = loadPreview?.skipped.filter(isProtectedWeeklyLoadSkip).length ?? 0;

  return (
    <article className={`employee-week-card${collapsed ? ' is-collapsed' : ''}`}>
      <header className="employee-week-card-header">
        <div className="employee-week-identity">
          <div className="employee-week-avatar" aria-hidden="true">
            {employee.fullName.trim().slice(0, 1).toLocaleUpperCase('es-CO')}
          </div>
          <div>
            <h4>{employee.fullName}</h4>
            <div className="employee-week-meta">
              {employeeBranch && (
                <span className={`branch-badge branch-badge-${employeeBranch.id.replace('branch-', '')}`}>
                  {employeeBranch.name}
                </span>
              )}
              {employee.role && <span>{employee.role === 'sala' ? 'Sala' : 'Domicilio'}</span>}
              {!employee.active && <span className="review-warning">Inactivo · visible por revisión</span>}
            </div>
          </div>
        </div>
        <div className="employee-week-header-right">
          <div className="employee-week-summary">
            <span>Horas asignadas</span>
            <strong>{formatAssignedHours(calculation.assignedMinutes)}</strong>
            <span className={`coverage-pill ${calculation.coverageStatus}`}>
              {coverageLabel}
            </span>
          </div>
          {onToggleCollapse && (
            <button
              type="button"
              className="subtle employee-collapse-toggle"
              aria-expanded={!collapsed}
              aria-controls={`employee-week-body-${employee.id}`}
              aria-label={collapsed ? `Expandir horarios de ${employee.fullName}` : `Minimizar horarios de ${employee.fullName}`}
              onClick={onToggleCollapse}
              title={collapsed ? 'Expandir horarios del empleado' : 'Minimizar horarios del empleado'}
            >
              <span>{collapsed ? 'Expandir' : 'Minimizar'}</span>
              <span aria-hidden="true">{collapsed ? '＋' : '−'}</span>
            </button>
          )}
        </div>
      </header>

      {!collapsed && (
        <div className="employee-week-body" id={`employee-week-body-${employee.id}`}>
          {(warningCount > 0 || calculation.coverageStatus === 'incomplete') && (
        <div className="employee-week-warnings" role="status">
          <strong>{warningCount ? `${warningCount} aviso(s) de revisión` : 'Semana incompleta'}</strong>
          {warningCount > 0 && (
            <ul>
              {reviewIssues.slice(0, 3).map((item, index) => (
                <li key={`${item.code}-${item.date ?? 'week'}-${index}`}>
                  {item.date ? `${item.date}: ` : ''}{issueLabel(item.code)}
                </li>
              ))}
              {warningCount > 3 && <li>Y {warningCount - 3} aviso(s) adicional(es).</li>}
            </ul>
          )}
          {calculation.coverageStatus === 'incomplete' && (
            <p>Completa las asignaciones o marca explícitamente “Día libre”.</p>
          )}
        </div>
      )}

      <section className="weekly-load-panel" aria-label={`Carga semanal para ${employee.fullName}`}>
        <div className="weekly-load-heading">
          <div>
            <h5>Aplicar un tipo de turno a la semana</h5>
            <p>
              {employee.habitualShiftKind
                ? `Turno habitual sugerido: ${KIND_LABEL[employee.habitualShiftKind]}.`
                : 'No hay un turno habitual configurado; elige uno para esta carga.'}
              {' '}La sugerencia no asigna turnos por sí sola. Los días libres y las fechas con revisión se conservan.
            </p>
          </div>
        </div>
        <p className="weekly-load-scope">
          Semana {schedule.week.startDate} — {addDaysToDate(schedule.week.endDateExclusive, -1)} · {employee.fullName} · destino: {formatBranchName(branches, loadBranchId)}
        </p>
        <div className="weekly-load-controls">
          <label>
            Tipo de turno
            <select value={loadKind} onChange={(event) => {
              setLoadKind(event.target.value as ScheduledShiftKind | '');
              setLoadPreview(null);
            }}>
              <option value="">Elige un turno…</option>
              {SCHEDULED_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}
            </select>
          </label>
          <label>
            Sede de destino
            <select
              aria-label="Sede de destino para turnos nuevos y reemplazados"
              value={loadBranchId}
              onChange={(event) => {
                setLoadBranchId(event.target.value);
                setLoadPreview(null);
              }}
            >
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <label>
            Día libre / descanso
            <select
              value={restDayWeekday}
              onChange={(event) => {
                const val = event.target.value;
                setRestDayWeekday(val === '' ? '' : Number(val));
                setLoadPreview(null);
              }}
            >
              <option value={0}>Domingo (Recomendado)</option>
              <option value={1}>Lunes</option>
              <option value={2}>Martes</option>
              <option value={3}>Miércoles</option>
              <option value={4}>Jueves</option>
              <option value={5}>Viernes</option>
              <option value={6}>Sábado</option>
              <option value="">Sin día libre fijo</option>
            </select>
          </label>
          <div className="weekly-load-action-buttons" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="primary" onClick={applyWeeklyLoadDirect} disabled={!loadKind}>
              Aplicar a la semana
            </button>
            <button
              type="button"
              className="subtle"
              aria-label="Previsualizar carga semanal"
              onClick={reviewWeeklyLoad}
              disabled={!loadKind}
              title="Ver resumen antes de aplicar"
            >
              Previsualizar
            </button>
          </div>
        </div>
        {loadPreview && (
          <div className="weekly-load-preview" role="status" aria-live="polite">
            <strong>
              {totalPreviewChanges > 0
                ? `Se reemplazarán ${replacementCount} turno(s) y se crearán ${newAssignmentCount} nuevo(s). ${protectedCount} fecha(s) protegida(s); ${loadPreview.skipped.length} omitida(s) en total.`
                : `No hay días disponibles para asignar. ${protectedCount} fecha(s) protegida(s); ${loadPreview.skipped.length} omitida(s) en total.`}
            </strong>
            {(loadPreview.assignments.length > 0 || (loadPreview.restDayAssignments?.length ?? 0) > 0) && (
              <ul className="weekly-load-list">
                {loadPreview.assignments.map((item) => (
                  <li key={item.date} className="weekly-load-change">
                    <span>{formatDate(item.date)}</span>
                    <span className="weekly-load-before">
                      <small>{item.replaces ? 'Turno actual' : 'Celda vacía'}</small>
                      <span>{item.replaces ? formatShiftRange(item.replaces) : 'Sin asignar'}</span>
                      {item.replaces && (
                        <small className="weekly-load-location">
                          Sede: {formatBranchName(branches, item.replaces.overrideBranchId ?? employee.branchId)}
                        </small>
                      )}
                    </span>
                    <span className="weekly-load-arrow" aria-hidden="true">→</span>
                    <span className="weekly-load-after">
                      <small>{item.replaces ? 'Reemplazo' : 'Nueva asignación'}</small>
                      <span>{item.template.label}</span>
                      <span>{formatTemplateRange(item.template)}</span>
                      <small className="weekly-load-location">Sede: {formatBranchName(branches, item.branchId)}</small>
                    </span>
                  </li>
                ))}
                {(loadPreview.restDayAssignments ?? []).map((item) => (
                  <li key={`rest-${item.date}`} className="weekly-load-change">
                    <span>{formatDate(item.date)}</span>
                    <span className="weekly-load-before">
                      <small>{item.replaces ? 'Turno actual' : 'Celda vacía'}</small>
                      <span>{item.replaces ? formatShiftRange(item.replaces) : 'Sin asignar'}</span>
                    </span>
                    <span className="weekly-load-arrow" aria-hidden="true">→</span>
                    <span className="weekly-load-after">
                      <small>{item.replaces ? 'Reemplazo' : 'Nueva asignación'}</small>
                      <span>Día libre / descanso</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {loadPreview.skipped.length > 0 && (
              <details>
                <summary>Ver días omitidos ({loadPreview.skipped.length})</summary>
                <ul className="weekly-load-list weekly-load-skipped">
                  {loadPreview.skipped.map((item) => (
                    <li key={`${item.date}-${item.reason}`}>
                      <span>{formatDate(item.date)}</span>
                      <span>{SKIP_LABEL[item.reason]}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {loadPreview.skipped.some((item) => item.reason === 'period-missing') && actions.onEnableMissingQuincenas && (
              <div className="weekly-load-missing-period-alert">
                <div className="alert-text">
                  <span>⚠️ Hay fechas omitidas porque falta el período de pago (quincena).</span>
                  <small className="muted">Habilita las quincenas con un clic para poder asignar turnos en todos los días.</small>
                </div>
                <button
                  type="button"
                  className="primary small btn-enable-inline"
                  onClick={() => {
                    actions.onEnableMissingQuincenas?.();
                    setLoadPreview(null);
                  }}
                >
                  ⚡ Habilitar quincenas de esta semana
                </button>
              </div>
            )}
            <div className="row weekly-load-actions">
              <button
                type="button"
                className="primary"
                disabled={totalPreviewChanges === 0}
                onClick={() => {
                  actions.onApplyWeeklyLoad(employee, loadPreview);
                  setLoadPreview(null);
                }}
              >
                Aplicar {totalPreviewChanges} cambio(s)
              </button>
              <button type="button" className="subtle" onClick={() => setLoadPreview(null)}>Cancelar</button>
            </div>
          </div>
        )}
      </section>

      <ol className="employee-week-days">
        {days.map((day) => {
          const period = day.periodResolution.status === 'available' ? day.periodResolution.period : undefined;
          const cellKey = period ? buildScheduleCellKey(employee.id, period.id, day.date) : '';
          const effectiveBranchId = period
            ? pendingBranches[cellKey] ?? day.branchId ?? employee.branchId
            : employee.branchId;

          return (
            <WeekDayAssignment
              key={day.date}
              employee={employee}
              day={day}
              branches={branches}
              branchId={effectiveBranchId}
              pendingBranchId={period ? pendingBranches[cellKey] : undefined}
              open={Boolean(cellKey && openCell === cellKey)}
              customizing={Boolean(cellKey && customizingCells[cellKey])}
              onToggle={() => actions.onToggleDay(employee, day, cellKey)}
              onBranchChange={(branchId) => actions.onChangeBranch(employee, day, cellKey, branchId)}
              onCancelBranch={() => actions.onCancelBranch(employee, day, cellKey)}
              onAssignTemplate={(template, branchId) => actions.onAssignTemplate(employee, day, branchId, template)}
              onAssignDayOff={(branchId) => actions.onAssignDayOff(employee, day, branchId)}
              onToggleCustom={() => actions.onToggleCustom(employee, day, cellKey)}
              onSaveCustom={(patch, branchId) => actions.onSaveCustom(employee, day, branchId, patch)}
              onEnableMissingQuincenas={actions.onEnableMissingQuincenas ? () => actions.onEnableMissingQuincenas?.() : undefined}
            />
          );
        })}
      </ol>
        </div>
      )}
    </article>
  );
}
