/**
 * Press-and-hold confirmation for actions that cannot be undone. Holding the pointer, Space
 * or Enter for `ms` confirms; releasing, leaving, or losing focus first cancels.
 */
export interface Hold {
  start(): void;
  cancel(): void;
  readonly holding: boolean;
}

export function createHold(ms: number, onDone: () => void, onChange: (holding: boolean) => void, timers: { set: typeof setTimeout; clear: typeof clearTimeout } = { set: setTimeout, clear: clearTimeout }): Hold {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (notify: boolean) => {
    if (timer === undefined) return;
    timers.clear(timer);
    timer = undefined;
    if (notify) onChange(false);
  };
  return {
    start() {
      if (timer !== undefined) return; // key repeat and a second pointer do not restart it
      onChange(true);
      timer = timers.set(() => {
        timer = undefined;
        onChange(false);
        onDone();
      }, ms);
    },
    cancel() {
      stop(true);
    },
    get holding() {
      return timer !== undefined;
    },
  };
}

/** Keys that hold a focused button down. */
export const holdKey = (key: string) => key === " " || key === "Enter";
