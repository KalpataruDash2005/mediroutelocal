import { post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { confirmDialog } from '../ui/dialog.js';

export function createActions({ state, feedback, reload }) {
  async function report(type, done) {
    try {
      await post(paths.driverReports(state.incident.id), { type });
      feedback(done);
    } catch (error) {
      feedback(`Not sent: ${error.message} Use radio or phone.`);
    }
  }

  /** A version-checked step on the mission, confirmed by the driver first. */
  async function progress(path, dialog, done) {
    const { incident } = state;
    const answer = await confirmDialog({ confirmLabel: dialog.title, ...dialog });
    if (!answer) return;
    try {
      await post(path(incident.id), {
        expectedVersion: incident.version,
        ...(answer.reason && { reason: answer.reason })
      });
      feedback(done);
    } catch (error) {
      feedback(error.message);
    }
    await reload();
  }

  return {
    obstruction: () => report('obstruction', 'Control has been alerted about the obstruction.'),
    contact: () =>
      report(
        'contact_request',
        state.controlPhone
          ? 'Control has been alerted. No call is placed: use Call control, radio or phone.'
          : 'Control has been alerted. No control number is set: use radio or phone.'
      ),

    onBoard: () =>
      progress(
        paths.patientOnBoard,
        { title: 'Patient on board', message: 'Record that the patient is in the ambulance?' },
        'Patient on board recorded.'
      ),

    arrive() {
      const name = state.incident.destinationFacility.name;
      if (state.incident.status === 'arrived') {
        return progress(
          paths.revertArrival,
          {
            title: 'Undo arrival',
            message: `Undo the arrival at ${name}?`,
            reasonLabel: 'Reason',
            reasonRequired: true
          },
          'Arrival undone.'
        );
      }
      return progress(
        paths.arrival,
        { title: 'Confirm arrival', message: `Record arrival at ${name}?` },
        `Arrival at ${name} recorded.`
      );
    }
  };
}
