const saveDebounce = 400;
const firstRetry = 5000;
const maximumRetry = 30000;
const probeInterval = 2000;

export function createSyncCoordinator(run: () => Promise<boolean>, probe: () => Promise<boolean>) {
  let active = false;
  let running = false;
  let urgentAt = Infinity;
  let savedAt = Infinity;
  let retryDelay = firstRetry;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let probeTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let reachable: boolean | undefined;

  function arm() {
    clearTimeout(timer);
    const deadline = Math.min(urgentAt, savedAt);
    if (!active || running || deadline === Infinity) return;
    timer = setTimeout(() => { void execute(); }, Math.max(0, deadline - Date.now()));
  }

  async function execute() {
    if (!active || running) return;
    urgentAt = savedAt = Infinity;
    running = true;
    try {
      if (await run()) {
        if (active) urgentAt = Math.min(urgentAt, Date.now() + retryDelay);
        retryDelay = Math.min(maximumRetry, retryDelay * 2);
      } else {
        retryDelay = firstRetry;
      }
    } finally {
      running = false;
      arm();
    }
  }

  function scheduleNow() {
    urgentAt = Date.now();
    retryDelay = firstRetry;
    arm();
  }

  async function watch(token: number) {
    const online = await probe();
    if (!active || token !== generation) return;
    const reconnected = reachable === false && online;
    reachable = online;
    if (reconnected) scheduleNow();
    probeTimer = setTimeout(() => { void watch(token); }, probeInterval);
  }

  function setActive(next: boolean) {
    if (active === next) return;
    active = next;
    generation++;
    reachable = undefined;
    clearTimeout(probeTimer);
    if (active) {
      scheduleNow();
      void watch(generation);
    } else {
      urgentAt = savedAt = Infinity;
      arm();
    }
  }

  return {
    setActive,
    saved() {
      if (!active) return;
      savedAt = Date.now() + saveDebounce;
      arm();
    },
    syncNow() {
      if (active && !running) scheduleNow();
    },
  };
}
