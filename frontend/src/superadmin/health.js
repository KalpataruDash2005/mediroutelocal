const LOOK = {
  ok: ['bg-success-container', 'text-on-success-container', 'bg-success', 'System healthy'],
  degraded: ['bg-warning-container', 'text-on-warning-container', 'bg-warning', 'System degraded'],
  unavailable: [
    'bg-critical-container',
    'text-on-critical-container',
    'bg-critical',
    'System unavailable'
  ]
};
const NEUTRAL = ['bg-neutral-container', 'text-on-neutral-container', 'bg-border-strong'];

/** The health endpoint returns plain JSON (no envelope), with 503 when unavailable. */
export function mountHealth(page) {
  const pill = document.getElementById('health-pill');
  const dot = document.getElementById('health-dot');
  const all = [...Object.values(LOOK), NEUTRAL];

  page.watch(
    async () => {
      try {
        const response = await fetch('/health/ready', { cache: 'no-store' });
        return (await response.json()).status;
      } catch {
        return 'unavailable';
      }
    },
    (status) => {
      const [background, text, dotColour, label] = LOOK[status] ?? LOOK.unavailable;
      for (const [bg, fg, mark] of all) {
        pill.classList.remove(bg, fg);
        dot.classList.remove(mark);
      }
      pill.classList.add(background, text);
      dot.classList.add(dotColour);
      document.getElementById('health-label').textContent = label;
    },
    { interval: 10000 }
  );
}
