const TONES = {
  ok: ['bg-success-container text-on-success-container', 'bg-success', 'Synced'],
  bad: ['bg-critical-container text-on-critical-container', 'bg-critical', 'Connection lost']
};
const ALL = Object.values(TONES).map(([pill, dot]) => [pill.split(' '), dot]);

function set(ok) {
  const [pill, dot, label] = TONES[ok ? 'ok' : 'bad'];
  const pillElement = document.getElementById('sync-pill');
  const dotElement = document.getElementById('sync-dot');
  for (const [classes, dotClass] of ALL) {
    pillElement.classList.remove(...classes);
    dotElement.classList.remove(dotClass);
  }
  pillElement.classList.add(...pill.split(' '));
  dotElement.classList.add(dot);
  document.getElementById('sync-label').textContent = label;
}

/** Wraps a loader so the header shows whether the last server call succeeded. */
export const tracked = (loader) => async () => {
  try {
    const data = await loader();
    set(true);
    return data;
  } catch (error) {
    set(false);
    throw error;
  }
};
