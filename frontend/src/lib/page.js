import { errorBox, loading, staleWarning } from '../ui/components.js';
import { h, replaceContent } from './dom.js';

export const POLL_MS = 5000;

/**
 * Lifecycle for one screen: timers, listeners and maps registered here are released when the
 * user navigates away.
 */
export function createPage() {
  const cleanups = [];
  let alive = true;

  const page = {
    onDispose: (cleanup) => cleanups.push(cleanup),

    /** A nested lifecycle that can be disposed on its own, e.g. the selected record. */
    child() {
      const nested = createPage();
      cleanups.push(() => nested.dispose());
      return nested;
    },
    dispose() {
      alive = false;
      cleanups.splice(0).forEach((cleanup) => cleanup());
    },

    /**
     * Loads data, optionally re-loads it every `interval` ms, and calls onData only when it
     * changed. After a failed refresh the last good data stays visible with a warning.
     */
    watch(loader, onData, { interval = 0, status } = {}) {
      let signature;
      let loadedAt;
      let sequence = 0;
      let timer;

      const reload = async () => {
        const ticket = ++sequence;
        try {
          const data = await loader();
          // Ignore responses that arrive after navigation or after a newer request.
          if (!alive || ticket !== sequence) return;
          loadedAt = new Date();
          status?.replaceChildren();
          const next = JSON.stringify(data);
          if (next !== signature) {
            signature = next;
            onData(data);
          }
        } catch (error) {
          if (!alive || ticket !== sequence) return;
          status?.replaceChildren(errorBox(error));
          if (loadedAt) status?.append(staleWarning(loadedAt));
          status?.append(
            h('button', { type: 'button', class: 'underline', onclick: reload }, 'Retry')
          );
        }
      };

      const tick = async () => {
        await reload();
        if (alive && interval) timer = setTimeout(tick, interval);
      };
      cleanups.push(() => clearTimeout(timer));
      tick();
      return reload;
    },

    /** A region that renders one resource, with loading, error and stale states. */
    live(loader, render, options = {}) {
      const status = h('div', null, loading());
      const content = h('div');
      const reload = page.watch(loader, (data) => replaceContent(content, render(data)), {
        ...options,
        status
      });
      return { element: h('div', null, status, content), reload };
    }
  };
  return page;
}
