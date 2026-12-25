/**
 * Wraps a socket event handler so an unexpected exception is logged instead of
 * crashing the process. Handlers still validate their own input.
 */
export function safe<Args extends unknown[]>(
  event: string,
  handler: (...args: Args) => void,
): (...args: Args) => void {
  return (...args: Args) => {
    try {
      handler(...args);
    } catch (err) {
      console.error(`[${event}] handler error:`, err);
    }
  };
}
