export type CopyFeedbackStatus = "idle" | "copied" | "error";

export interface CopyFeedbackOptions {
  writeText?: (text: string) => Promise<void>;
  onStatus: (status: CopyFeedbackStatus) => void;
  durationMs?: number;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface CopyFeedbackController {
  copy(text: string): Promise<boolean>;
  reset(): void;
  cancel(): void;
}

type BrowserRuntime = {
  navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } };
  setTimeout?: (callback: () => void, delayMs: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
};

const browserRuntime = globalThis as unknown as BrowserRuntime;

async function writeToClipboard(text: string): Promise<void> {
  const writeText = browserRuntime.navigator?.clipboard?.writeText;
  if (writeText === undefined) throw new Error("Clipboard unavailable");
  await writeText.call(browserRuntime.navigator?.clipboard, text);
}

/**
 * Runs clipboard writes and emits feedback only for the latest user action.
 * Product UI owns the status text, styling, and the lifetime of this controller.
 */
export function createCopyFeedback(
  options: CopyFeedbackOptions,
): CopyFeedbackController {
  const durationMs = Number.isFinite(options.durationMs)
    ? Math.max(0, options.durationMs ?? 1500)
    : 1500;
  const schedule =
    options.schedule ??
    ((callback: () => void, delayMs: number) =>
      browserRuntime.setTimeout?.(callback, delayMs));
  const cancel =
    options.cancel ?? ((handle: unknown) => browserRuntime.clearTimeout?.(handle));
  const writeText = options.writeText ?? writeToClipboard;

  let generation = 0;
  let timer: unknown;

  function clearTimer() {
    if (timer !== undefined) {
      cancel(timer);
      timer = undefined;
    }
  }

  function reset() {
    generation += 1;
    clearTimer();
    options.onStatus("idle");
  }

  return {
    async copy(text) {
      const currentGeneration = ++generation;
      clearTimer();
      options.onStatus("idle");
      try {
        await writeText(text);
      } catch {
        if (currentGeneration === generation) {
          options.onStatus("error");
        }
        return false;
      }

      if (currentGeneration !== generation) return true;
      options.onStatus("copied");
      timer = schedule(() => {
        if (currentGeneration !== generation) return;
        timer = undefined;
        options.onStatus("idle");
      }, durationMs);
      return true;
    },
    reset,
    cancel() {
      generation += 1;
      clearTimer();
    },
  };
}
