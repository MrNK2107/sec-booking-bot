// Known event types and their usual start times on the Saveetha booking page.
// The dashboard also loads the live list from the portal, so new events still show up.
const EVENT_TYPES = Object.freeze({
  MODULE_ASSESSMENT: 'Module Assessment',
  CIA_II_EXAM: 'CIA-II EXAM',
  VIVA: 'VIVA',
  PHOTOGRAPHS: 'SCOFT First-Year UG Learners Individual Photographs',
  ASSETTO_CORSA: 'Assetto Corsa Car Gameplay Experience',
  HOGWARTS_LEGACY: 'Hogwarts Legacy Gameplay Experience',
  X_PLANE_12: 'X-Plane 12 Flight Simulation Experience',
});

const ACADEMIC_SLOTS = ['8 a.m.', '9:45 a.m.', '1:15 p.m.', '3 p.m.'];

const TIME_SLOTS = Object.freeze({
  [EVENT_TYPES.MODULE_ASSESSMENT]: ACADEMIC_SLOTS,
  [EVENT_TYPES.CIA_II_EXAM]: ACADEMIC_SLOTS,
  [EVENT_TYPES.VIVA]: ACADEMIC_SLOTS,
  [EVENT_TYPES.PHOTOGRAPHS]: ['9 a.m.', '9:45 a.m.', '10:15 a.m.', '10:45 a.m.', '1:15 p.m.', '1:45 p.m.', '2:15 p.m.', '3 p.m.', '3:30 p.m.'],
  [EVENT_TYPES.ASSETTO_CORSA]: ['9:45 a.m.', '10:30 a.m.', '1:15 p.m.', '2 p.m.', '3 p.m.', '3:45 p.m.'],
  [EVENT_TYPES.HOGWARTS_LEGACY]: ['9:45 a.m.', '10:30 a.m.', '1:15 p.m.', '2 p.m.', '3 p.m.', '3:45 p.m.'],
  [EVENT_TYPES.X_PLANE_12]: ['9:45 a.m.', '10:30 a.m.', '1:15 p.m.', '2 p.m.', '3 p.m.', '3:45 p.m.'],
});

const VENUES = ['1731', '1852', '4731'];

module.exports = { EVENT_TYPES, TIME_SLOTS, VENUES };
