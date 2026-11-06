// Independent of auth and clipboard reconnects: a tray-resident app keeps polling.
export function createUpdateMonitor({ checkForUpdate, isUpdating = () => false, now = Date.now,
  timers = globalThis, interval = 300_000, cooldown = 30_000, onError = () => {} }) {
  let busy = false;
  let lastAttempt = -Infinity;
  let startupTimer;
  let periodicTimer;
  let started = false;
  async function request() {
    const time = now();
    if (busy || isUpdating() || (time >= lastAttempt && time - lastAttempt < cooldown)) return false;
    busy = true;
    lastAttempt = time;
    try { await checkForUpdate(); return true; }
    catch (error) { onError(error); return false; }
    finally { busy = false; }
  }
  return {
    request,
    start() {
      if (started) return;
      started = true;
      startupTimer = timers.setTimeout(() => { void request(); }, 1200);
      periodicTimer = timers.setInterval(() => { void request(); }, interval);
    },
    stop() {
      timers.clearTimeout(startupTimer);
      timers.clearInterval(periodicTimer);
      started = false;
    },
  };
}

async function close(update) { try { await update?.close(); } catch {} }

export async function refreshAvailableUpdate({ check, getCurrent, isUpdating, onAvailable }) {
  if (isUpdating()) return;
  const update = await check({ timeout: 15_000 });
  if (!update) return;
  // A manual install can start while the network request is pending.
  const previous = getCurrent();
  if (isUpdating() || previous?.version === update.version) { await close(update); return; }
  onAvailable(update);
  await close(previous);
}
