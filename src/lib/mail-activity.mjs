const sampleInterval = 15_000;
const idleAfter = 60_000;

export function watchMailActivity(sample, isForeground) {
  let foreground = isForeground();
  let sampledAt = performance.now();
  let activeUntil = 0;

  function sampleThrough(now) {
    // Skip the elapsed interval when the renderer was suspended.
    const elapsed = now - sampledAt <= 2 * sampleInterval
      ? Math.max(0, Math.min(now, activeUntil) - sampledAt)
      : 0;
    sampledAt = now;
    return foreground ? elapsed : 0;
  }

  function sync() {
    const elapsed = sampleThrough(performance.now());
    foreground = isForeground();
    if (!foreground) activeUntil = 0;
    if (elapsed || foreground) sample(elapsed, foreground);
  }

  const timer = setInterval(sync, sampleInterval);
  return {
    use() {
      if (!foreground || !isForeground()) return;
      const now = performance.now();
      const elapsed = now > activeUntil ? sampleThrough(now) : 0;
      activeUntil = now + idleAfter;
      if (elapsed) sample(elapsed, true);
    },
    sync,
    pause() {
      const elapsed = sampleThrough(performance.now());
      activeUntil = 0;
      if (elapsed) sample(elapsed, false);
    },
    stop() {
      clearInterval(timer);
      sync();
    },
  };
}
