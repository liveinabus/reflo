import { Accuracy, watchPositionAsync, type LocationObject, type LocationSubscription } from 'expo-location';

const fixTimeoutMs = 15_000;
const usableAccuracyMeters = 50;

export function acquireLocationFix(approximatePermission: boolean): Promise<LocationObject | null> {
  const startedAt = Date.now();
  const deadline = startedAt + fixTimeoutMs;

  return new Promise((resolve) => {
    let subscription: LocationSubscription | undefined;
    let bestFix: LocationObject | null = null;
    let finished = false;
    const timer = setTimeout(() => finish(bestFix), fixTimeoutMs);

    function finish(fix: LocationObject | null) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      subscription?.remove();
      resolve(fix && Date.now() - fix.timestamp <= fixTimeoutMs ? fix : null);
    }

    // High priority can use GPS. Android still limits updates to coarse data when requested by the user.
    void watchPositionAsync(
      { accuracy: Accuracy.High, timeInterval: 1000, distanceInterval: 0, mayShowUserSettingsDialog: false },
      (fix) => {
        if (finished) return;
        const now = Date.now();
        if (now >= deadline) {
          finish(bestFix);
          return;
        }
        if (fix.timestamp < startedAt || fix.timestamp > now) return;

        const accuracy = fix.coords.accuracy ?? Infinity;
        if (approximatePermission || accuracy <= usableAccuracyMeters) {
          finish(fix);
        } else if (!bestFix || accuracy <= (bestFix.coords.accuracy ?? Infinity)) {
          bestFix = fix;
        }
      },
      () => finish(bestFix),
    ).then((watch) => {
      if (finished) watch.remove();
      else subscription = watch;
    }, () => finish(bestFix));
  });
}

export function isLowConfidence(fix: LocationObject): boolean {
  return fix.coords.accuracy === null || fix.coords.accuracy > usableAccuracyMeters;
}
