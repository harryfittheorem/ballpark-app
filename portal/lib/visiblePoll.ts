/** Reset the interval on resume so a pending tick cannot double the refresh. */
export function visiblePoll(refresh: () => void, delay: number, focus = false) {
  let timer: number | undefined;
  let resumed = -Infinity;
  const tick = () => { if (!document.hidden) refresh(); };
  const onFocus = () => { if (performance.now() - resumed > 500) tick(); };
  const sync = () => {
    window.clearInterval(timer);
    timer = undefined;
    if (!document.hidden) timer = window.setInterval(tick, delay);
  };
  const visibility = () => {
    sync();
    if (!document.hidden) { resumed = performance.now(); refresh(); }
  };
  sync();
  document.addEventListener('visibilitychange', visibility);
  if (focus) window.addEventListener('focus', onFocus);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('focus', onFocus);
  };
}
