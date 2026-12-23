/** Only the newest of several overlapping requests may act on its answer (T-282). */
export function latestOnly() {
  let current = 0;
  return {
    /** Start a request; the function tells whether it is still the newest one. */
    begin(): () => boolean {
      const mine = ++current;
      return () => mine === current;
    },
    /** Drop the request in flight, if any. */
    cancel(): void {
      current++;
    },
  };
}
