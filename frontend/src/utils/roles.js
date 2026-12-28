export const ROLE_LABELS = {
  tenant_admin: 'Superadmin',
  paramedic: 'Paramedic',
  ambulance_operator: 'Ambulance Driver',
  dispatcher: 'Dispatcher',
  operations_manager: 'Operations Manager',
  hospital_operator: 'Hospital Operator'
};

const HOMES = {
  tenant_admin: '/superadmin.html',
  paramedic: '/paramedic.html',
  ambulance_operator: '/driver.html'
};

export const PAGE_LABELS = {
  tenant_admin: 'Superadmin Control',
  paramedic: 'Patient & Hospitals',
  ambulance_operator: 'Driver Live Map'
};

export const homeFor = (role) => HOMES[role] ?? null;

/** The superadmin may open every page; other roles only their own. */
export const canOpen = (role, path) => role === 'tenant_admin' || HOMES[role] === path;

export const can = (user, permission) => Boolean(user?.permissions?.includes(permission));
