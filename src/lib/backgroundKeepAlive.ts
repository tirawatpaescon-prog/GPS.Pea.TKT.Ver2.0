/**
 * Background Keep-Alive & Mobile Session Retention
 *
 * Features:
 * 1. Screen WakeLock API: keeps the screen on while operating in the field.
 * 2. Background Web Worker Heartbeat: prevents aggressive browser tab freezing when switching apps.
 * 3. Page Lifecycle API: safely preserves and restores WakeLock on visibilitychange / pageshow.
 */

let wakeLockSentinel: any = null;
let heartbeatWorker: Worker | null = null;
let heartbeatWorkerUrl: string | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let visibilityHandler: (() => void) | null = null;
let pageShowHandler: ((e: PageTransitionEvent) => void) | null = null;

/**
 * Request Screen WakeLock (keeps phone screen awake during field operations)
 */
export async function requestWakeLock(): Promise<boolean> {
  if (typeof window === 'undefined' || !('wakeLock' in navigator)) {
    return false;
  }
  try {
    if (wakeLockSentinel && !wakeLockSentinel.released) {
      return true;
    }
    wakeLockSentinel = await (navigator as any).wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Release Screen WakeLock
 */
export async function releaseWakeLock() {
  if (wakeLockSentinel) {
    try {
      await wakeLockSentinel.release();
    } catch {}
    wakeLockSentinel = null;
  }
}

/**
 * Start background keep-alive heartbeat via lightweight Web Worker
 */
export function startBackgroundHeartbeat() {
  if (typeof window === 'undefined') return;

  if (!heartbeatWorker && typeof Worker !== 'undefined') {
    try {
      const workerBlob = new Blob(
        [
          `let timer = null;
          self.onmessage = function(e) {
            if (e.data === 'start') {
              if (timer) clearInterval(timer);
              timer = setInterval(() => {
                self.postMessage('ping');
              }, 15000);
            } else if (e.data === 'stop') {
              if (timer) clearInterval(timer);
              timer = null;
            }
          };`
        ],
        { type: 'application/javascript' }
      );
      heartbeatWorkerUrl = URL.createObjectURL(workerBlob);
      heartbeatWorker = new Worker(heartbeatWorkerUrl);

      heartbeatWorker.onmessage = () => {
        try {
          sessionStorage.setItem('pea_last_heartbeat', Date.now().toString());
        } catch {}
      };

      heartbeatWorker.postMessage('start');
    } catch {
      // Fallback handled by interval below
    }
  }

  if (!heartbeatInterval) {
    heartbeatInterval = setInterval(() => {
      try {
        sessionStorage.setItem('pea_last_active', Date.now().toString());
      } catch {}
    }, 20000);
  }

  requestWakeLock();

  if (!visibilityHandler) {
    visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
        try {
          sessionStorage.setItem('pea_last_resumed', Date.now().toString());
        } catch {}
      }
    };
    document.addEventListener('visibilitychange', visibilityHandler);
  }

  if (!pageShowHandler) {
    pageShowHandler = (e: PageTransitionEvent) => {
      if (e.persisted) {
        requestWakeLock();
      }
    };
    window.addEventListener('pageshow', pageShowHandler);
  }
}

/**
 * Stop background heartbeat and clean up listeners/object URLs
 */
export function stopBackgroundHeartbeat() {
  if (heartbeatWorker) {
    try {
      heartbeatWorker.postMessage('stop');
      heartbeatWorker.terminate();
    } catch {}
    heartbeatWorker = null;
  }
  if (heartbeatWorkerUrl) {
    try {
      URL.revokeObjectURL(heartbeatWorkerUrl);
    } catch {}
    heartbeatWorkerUrl = null;
  }
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
  if (pageShowHandler) {
    window.removeEventListener('pageshow', pageShowHandler);
    pageShowHandler = null;
  }
  releaseWakeLock();
}
