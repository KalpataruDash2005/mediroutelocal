import { post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { confirmDialog } from '../ui/dialog.js';

export function createActions({ state, feedback, reload }) {
  async function report(type, done) {
    try {
      await post(paths.driverReports(state.incident.id), { type });
      feedback(done);
    } catch (error) {
      feedback(error.message);
    }
  }

  return {
    obstruction: () => report('obstruction', 'Obstruction recorded in the incident timeline.'),
    contact: () =>
      report(
        'contact_request',
        'Contact request recorded in the incident timeline. No call is placed: use radio or phone.'
      ),

    /** Discards the simulated trip so it is rebuilt from the latest server position. */
    async recalculate() {
      clearInterval(state.trip?.timer);
      state.trip = null;
      await reload();
      feedback('Simulated route recalculated.');
    },

    async arrive() {
      const { incident } = state;
      const name = incident.destinationFacility.name;
      const answer = await confirmDialog({
        title: 'Confirm arrival',
        message: `Record arrival at ${name}?`,
        confirmLabel: 'Confirm arrival'
      });
      if (!answer) return;
      try {
        await post(paths.arrival(incident.id), { expectedVersion: incident.version });
        feedback(`Arrival at ${name} recorded.`);
      } catch (error) {
        feedback(error.message);
      }
      await reload();
    }
  };
}
