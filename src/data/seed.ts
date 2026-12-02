import {
  Branch,
  Company,
  Employee,
  PayPeriod,
  PayrollSettings,
  Shift
} from '../types/payroll';

export const seededCompany: Company = {
  id: 'company-qbano',
  name: 'Sandwich Qbano'
};

export const seededBranches: Branch[] = [
  {
    id: 'branch-unicentro',
    companyId: seededCompany.id,
    name: 'Unicentro',
    defaultStartTime: '08:00',
    defaultEndTime: '17:00',
    timezone: 'America/Bogota',
    shiftTemplates: [
      {
        id: 'unicentro-ls-normal',
        kind: 'normal',
        label: 'Normal L-S',
        startTime: '14:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'mon-sat'
      },
      {
        id: 'unicentro-ls-partido',
        kind: 'partido',
        label: 'Partido L-S',
        startTime: '11:00',
        endTime: '14:00',
        secondStart: '18:00',
        secondEnd: '22:00',
        breakMinutes: 0,
        dayScope: 'mon-sat'
      },
      {
        id: 'unicentro-ls-doblado',
        kind: 'doblado',
        label: 'Doblado L-S',
        startTime: '11:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'mon-sat'
      },
      {
        id: 'unicentro-dom-normal',
        kind: 'normal',
        label: 'Normal DOM',
        startTime: '14:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'sun'
      },
      {
        id: 'unicentro-dom-partido',
        kind: 'partido',
        label: 'Partido DOM',
        startTime: '10:00',
        endTime: '14:00',
        secondStart: '18:00',
        secondEnd: '22:00',
        breakMinutes: 0,
        dayScope: 'sun'
      },
      {
        id: 'unicentro-dom-doblado',
        kind: 'doblado',
        label: 'Doblado DOM',
        startTime: '10:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'sun'
      }
    ]
  },
  {
    id: 'branch-unico',
    companyId: seededCompany.id,
    name: 'Único',
    defaultStartTime: '09:00',
    defaultEndTime: '18:00',
    timezone: 'America/Bogota',
    shiftTemplates: [
      {
        id: 'unico-dj-normal',
        kind: 'normal',
        label: 'Normal DOM-JUE',
        startTime: '14:00',
        endTime: '21:00',
        breakMinutes: 0,
        dayScope: 'sun-thu'
      },
      {
        id: 'unico-dj-partido',
        kind: 'partido',
        label: 'Partido DOM-JUE',
        startTime: '11:00',
        endTime: '14:00',
        secondStart: '18:00',
        secondEnd: '21:00',
        breakMinutes: 0,
        dayScope: 'sun-thu'
      },
      {
        id: 'unico-dj-doblado',
        kind: 'doblado',
        label: 'Doblado DOM-JUE',
        startTime: '11:00',
        endTime: '21:00',
        breakMinutes: 0,
        dayScope: 'sun-thu'
      },
      {
        id: 'unico-vs-normal',
        kind: 'normal',
        label: 'Normal VIE-SÁB',
        startTime: '14:00',
        endTime: '21:30',
        breakMinutes: 0,
        dayScope: 'fri-sat'
      },
      {
        id: 'unico-vs-partido',
        kind: 'partido',
        label: 'Partido VIE-SÁB',
        startTime: '11:00',
        endTime: '14:00',
        secondStart: '18:00',
        secondEnd: '21:30',
        breakMinutes: 0,
        dayScope: 'fri-sat'
      },
      {
        id: 'unico-vs-doblado',
        kind: 'doblado',
        label: 'Doblado VIE-SÁB',
        startTime: '11:00',
        endTime: '21:30',
        breakMinutes: 0,
        dayScope: 'fri-sat'
      }
    ]
  },
  {
    id: 'branch-avenida',
    companyId: seededCompany.id,
    name: 'Avenida',
    defaultStartTime: '10:00',
    defaultEndTime: '19:00',
    timezone: 'America/Bogota',
    shiftTemplates: [
      {
        id: 'avenida-sala-normal',
        kind: 'normal',
        label: 'Normal Sala',
        startTime: '14:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'all',
        role: 'sala'
      },
      {
        id: 'avenida-sala-partido',
        kind: 'partido',
        label: 'Partido Sala',
        startTime: '11:00',
        endTime: '14:00',
        secondStart: '18:00',
        secondEnd: '22:00',
        breakMinutes: 0,
        dayScope: 'all',
        role: 'sala'
      },
      {
        id: 'avenida-sala-doblado',
        kind: 'doblado',
        label: 'Doblado Sala',
        startTime: '11:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'all',
        role: 'sala'
      },
      {
        id: 'avenida-domi-normal',
        kind: 'normal',
        label: 'Normal Domicilio',
        startTime: '15:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'all',
        role: 'domicilio'
      },
      {
        id: 'avenida-domi-partido',
        kind: 'partido',
        label: 'Partido Domicilio',
        startTime: '12:00',
        endTime: '15:00',
        secondStart: '18:00',
        secondEnd: '22:00',
        breakMinutes: 0,
        dayScope: 'all',
        role: 'domicilio'
      },
      {
        id: 'avenida-domi-doblado',
        kind: 'doblado',
        label: 'Doblado Domicilio',
        startTime: '12:00',
        endTime: '22:00',
        breakMinutes: 0,
        dayScope: 'all',
        role: 'domicilio'
      }
    ]
  }
];

export const defaultSettings: PayrollSettings = {
  nocturnalStart: '19:00',
  nocturnalEnd: '06:00',
  dailyOrdinaryHours: 7,
  weeklyOrdinaryHours: 46,
  monthlyHoursBase: 220,
  smlmv: 1423500,
  transportAllowance: 162000,
  multipliers: {
    RN: 0.35,
    HED: 0.25,
    HEN: 0.75,
    DOM_DIURNO: 0.8,
    DOM_NOCT: 1.8,
    RN_DOM: 1.15,
    HED_DOM: 2.05,
    HEN_DOM: 2.55
  },
  adminPin: '1234'
};

export const seededEmployees: Employee[] = [
  // 3 empleados iniciales principales (1 por sede para retrocompatibilidad de índices 0, 1, 2)
  {
    id: 'emp-1',
    companyId: seededCompany.id,
    branchId: 'branch-unicentro',
    fullName: 'Laura Martínez',
    documentId: '10101010',
    baseMonthlySalary: 1650000,
    active: true,
    pin: '1010',
    habitualShiftKind: 'normal'
  },
  {
    id: 'emp-2',
    companyId: seededCompany.id,
    branchId: 'branch-unico',
    fullName: 'Juan Camilo Rojas',
    documentId: '20202020',
    baseMonthlySalary: 1550000,
    active: true,
    pin: '2020',
    habitualShiftKind: 'normal'
  },
  {
    id: 'emp-3',
    companyId: seededCompany.id,
    branchId: 'branch-avenida',
    fullName: 'Valentina Pérez',
    documentId: '30303030',
    baseMonthlySalary: 1700000,
    active: true,
    role: 'sala',
    pin: '3030',
    habitualShiftKind: 'partido'
  },

  // Empleados adicionales Unicentro (total 3 en Unicentro)
  {
    id: 'emp-4',
    companyId: seededCompany.id,
    branchId: 'branch-unicentro',
    fullName: 'Carlos Andrés Gómez',
    documentId: '10102020',
    baseMonthlySalary: 1550000,
    active: true,
    pin: '2020',
    habitualShiftKind: 'partido'
  },
  {
    id: 'emp-5',
    companyId: seededCompany.id,
    branchId: 'branch-unicentro',
    fullName: 'Daniela Morales',
    documentId: '10103030',
    baseMonthlySalary: 1600000,
    active: true,
    pin: '3030',
    habitualShiftKind: 'doblado'
  },

  // Empleados adicionales Único (total 3 en Único)
  {
    id: 'emp-6',
    companyId: seededCompany.id,
    branchId: 'branch-unico',
    fullName: 'Andrés Felipe Ospina',
    documentId: '20203030',
    baseMonthlySalary: 1550000,
    active: true,
    pin: '3030',
    habitualShiftKind: 'partido'
  },
  {
    id: 'emp-7',
    companyId: seededCompany.id,
    branchId: 'branch-unico',
    fullName: 'Mariana Echeverry',
    documentId: '20204040',
    baseMonthlySalary: 1600000,
    active: true,
    pin: '4040',
    habitualShiftKind: 'doblado'
  },

  // Empleados adicionales Avenida (total 3 en Avenida: sala y domicilio)
  {
    id: 'emp-8',
    companyId: seededCompany.id,
    branchId: 'branch-avenida',
    fullName: 'Mateo Caicedo',
    documentId: '30304040',
    baseMonthlySalary: 1650000,
    active: true,
    role: 'sala',
    pin: '4040',
    habitualShiftKind: 'normal'
  },
  {
    id: 'emp-9',
    companyId: seededCompany.id,
    branchId: 'branch-avenida',
    fullName: 'Santiago Restrepo',
    documentId: '30305050',
    baseMonthlySalary: 1750000,
    active: true,
    role: 'domicilio',
    pin: '5050',
    habitualShiftKind: 'normal'
  }
];

export const seededPayPeriods: PayPeriod[] = [
  // Enero 2026 (base para pruebas históricas)
  {
    id: 'period-2026-01-1',
    companyId: seededCompany.id,
    startDate: '2026-01-01',
    endDate: '2026-01-15',
    label: '1ra Quincena Enero 2026 (2026-01-01 a 2026-01-15)'
  },
  {
    id: 'period-2026-01-2',
    companyId: seededCompany.id,
    startDate: '2026-01-16',
    endDate: '2026-01-31',
    label: '2da Quincena Enero 2026 (2026-01-16 a 2026-01-31)'
  },

  // Noviembre 2026 (período actual)
  {
    id: 'period-2026-11-1',
    companyId: seededCompany.id,
    startDate: '2026-11-01',
    endDate: '2026-11-15',
    label: '1ra Quincena Noviembre 2026 (2026-11-01 a 2026-11-15)'
  },
  {
    id: 'period-2026-11-2',
    companyId: seededCompany.id,
    startDate: '2026-11-16',
    endDate: '2026-11-30',
    label: '2da Quincena Noviembre 2026 (2026-11-16 a 2026-11-30)'
  },

  // Diciembre 2026
  {
    id: 'period-2026-12-1',
    companyId: seededCompany.id,
    startDate: '2026-12-01',
    endDate: '2026-12-15',
    label: '1ra Quincena Diciembre 2026 (2026-12-01 a 2026-12-15)'
  },
  {
    id: 'period-2026-12-2',
    companyId: seededCompany.id,
    startDate: '2026-12-16',
    endDate: '2026-12-31',
    label: '2da Quincena Diciembre 2026 (2026-12-16 a 2026-12-31)'
  }
];

export const seededShifts: Shift[] = [
  {
    id: 's-1',
    employeeId: 'emp-1',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-01',
    startTime: '08:00',
    endTime: '17:00',
    breakMinutes: 0
  },
  {
    id: 's-2',
    employeeId: 'emp-1',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-02',
    startTime: '12:00',
    endTime: '22:00',
    breakMinutes: 0
  },
  {
    id: 's-3',
    employeeId: 'emp-2',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-03',
    startTime: '20:00',
    endTime: '04:00',
    breakMinutes: 0
  },
  {
    id: 's-4',
    employeeId: 'emp-3',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-04',
    startTime: '09:00',
    endTime: '19:00',
    breakMinutes: 0
  },
  // Unicentro
  {
    id: 's-5',
    employeeId: 'emp-4',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-02',
    startTime: '11:00',
    endTime: '14:00',
    secondStart: '18:00',
    secondEnd: '22:00',
    breakMinutes: 0,
    templateId: 'unicentro-ls-partido'
  },
  {
    id: 's-6',
    employeeId: 'emp-5',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-03',
    startTime: '14:00',
    endTime: '22:00',
    breakMinutes: 0,
    templateId: 'unicentro-ls-normal'
  },
  // Único
  {
    id: 's-7',
    employeeId: 'emp-6',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-01',
    startTime: '11:00',
    endTime: '14:00',
    secondStart: '18:00',
    secondEnd: '21:00',
    breakMinutes: 0,
    templateId: 'unico-dj-partido'
  },
  {
    id: 's-8',
    employeeId: 'emp-7',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-02',
    startTime: '14:00',
    endTime: '21:30',
    breakMinutes: 0,
    templateId: 'unico-vs-normal'
  },
  // Avenida
  {
    id: 's-9',
    employeeId: 'emp-8',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-02',
    startTime: '14:00',
    endTime: '22:00',
    breakMinutes: 0,
    templateId: 'avenida-sala-normal'
  },
  {
    id: 's-10',
    employeeId: 'emp-9',
    payPeriodId: 'period-2026-01-1',
    date: '2026-01-03',
    startTime: '15:00',
    endTime: '22:00',
    breakMinutes: 0,
    templateId: 'avenida-domi-normal'
  },
  // Turnos semana actual (2026-11-30 a 2026-12-06)
  {
    id: 's-11',
    employeeId: 'emp-1',
    payPeriodId: 'period-2026-11-2',
    date: '2026-11-30',
    startTime: '08:00',
    endTime: '17:00',
    breakMinutes: 0,
    templateId: 'unicentro-ls-normal'
  },
  {
    id: 's-12',
    employeeId: 'emp-2',
    payPeriodId: 'period-2026-12-1',
    date: '2026-12-01',
    startTime: '11:00',
    endTime: '14:00',
    secondStart: '18:00',
    secondEnd: '21:00',
    breakMinutes: 0,
    templateId: 'unico-dj-partido'
  },
  {
    id: 's-13',
    employeeId: 'emp-3',
    payPeriodId: 'period-2026-12-1',
    date: '2026-12-02',
    startTime: '11:00',
    endTime: '14:00',
    secondStart: '18:00',
    secondEnd: '22:00',
    breakMinutes: 0,
    templateId: 'avenida-sala-partido'
  }
];
