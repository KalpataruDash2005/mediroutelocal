import { createPage } from '../lib/page.js';
import { boot } from '../ui/boot.js';
import { mountHospitals } from './hospitals.js';
import { mountPatient } from './patient.js';

const byId = (id) => document.getElementById(id);
const ACTIVE = 'bg-primary text-on-primary';
const IDLE = 'bg-surface-subtle text-text-secondary border border-border';
const PANELS = { patient: 'grid', hospitals: 'flex' };

boot('/paramedic.html', (user) => {
  const [, editId] = window.location.hash.match(/^#hospitals\/?(.*)$/) ?? [];
  const startOnHospitals = window.location.hash.startsWith('#hospitals');
  const page = createPage();
  const resize = {};

  function show(name) {
    for (const [panel, display] of Object.entries(PANELS)) {
      const active = panel === name;
      byId(`panel-${panel}`).classList.toggle('hidden', !active);
      byId(`panel-${panel}`).classList.toggle(display, active);
      const tab = byId(`tab-${panel}`);
      tab.setAttribute('aria-selected', String(active));
      tab.classList.remove(...ACTIVE.split(' '), ...IDLE.split(' '));
      tab.classList.add(...(active ? ACTIVE : IDLE).split(' '));
    }
    resize[name]?.();
  }

  show(startOnHospitals ? 'hospitals' : 'patient');
  resize.patient = mountPatient(page, user);
  resize.hospitals = mountHospitals(page, user, { editId });
  resize[startOnHospitals ? 'hospitals' : 'patient']();
  for (const name of Object.keys(PANELS)) {
    byId(`tab-${name}`).addEventListener('click', () => show(name));
  }
});
