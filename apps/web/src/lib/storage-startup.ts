// The SQLite SAH pool owns every file in its directory until the page goes away.
// Queue before starting the worker so waiting does not consume its handshake timeout.
export function isPoolBusy(error: unknown): boolean {
  return error instanceof Error && (
    error.message.includes('Access Handles cannot be created if there is another open Access Handle') ||
    (error.message.includes('createSyncAccessHandle') && /NoModificationAllowedError|already in use/.test(error.message))
  );
}

export async function startExclusiveStorage(
  open: () => Promise<void>,
  onWaiting: () => void,
  locks: LockManager | undefined,
): Promise<void> {
  let notified = false;
  const waiting = () => {
    if (!notified) onWaiting();
    notified = true;
  };

  // A previous build may own OPFS without owning a Web Lock. A failed SAH
  // installation is cached inside that worker, so every retry needs a new one.
  async function openPool() {
    let delay = 200;
    for (;;) {
      try {
        await open();
        return;
      } catch (error) {
        if (!isPoolBusy(error)) throw error;
        if (delay >= 800) waiting();
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 5000);
      }
    }
  }

  if (!locks) return openPool();
  const timer = setTimeout(waiting, 600);
  try {
    await new Promise<void>((resolve, reject) => {
      void locks.request('heyta-web:opfs', async () => {
        clearTimeout(timer);
        await openPool();
        resolve();
        // A page-scoped lock also protects the logout/erase sequence after
        // worker termination. Closing or reloading the owner releases it.
        await new Promise<never>(() => {});
      }).catch(reject);
    });
  } finally {
    clearTimeout(timer);
  }
}
