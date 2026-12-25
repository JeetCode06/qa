/**
 * Displays the time left in a phase. Purely cosmetic: the server's timer
 * decides when a phase ends. The deadline is computed from the time left that
 * the server reported, so differences between client and server clocks don't
 * matter; only the network delay of one message does.
 */
export class Countdown {
  private deadline = 0;
  private duration = 1;
  private interval: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly label: HTMLElement,
    private readonly track: HTMLElement,
    private readonly bar: HTMLElement,
  ) {}

  start(remainingMs: number, durationMs: number): void {
    this.deadline = performance.now() + remainingMs;
    this.duration = Math.max(1, durationMs);
    this.show();
    this.update();
    this.interval ??= setInterval(() => this.update(), 100);
  }

  /** Shows a fixed amount of time left, e.g. while the game is paused. */
  freeze(remainingMs: number, durationMs: number): void {
    this.clearInterval();
    this.deadline = performance.now() + remainingMs;
    this.duration = Math.max(1, durationMs);
    this.show();
    this.render(remainingMs);
  }

  stop(): void {
    this.clearInterval();
    this.container.hidden = true;
    this.track.hidden = true;
  }

  private show(): void {
    this.container.hidden = false;
    this.track.hidden = false;
  }

  private clearInterval(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  private update(): void {
    this.render(Math.max(0, this.deadline - performance.now()));
  }

  private render(left: number): void {
    this.label.textContent = String(Math.ceil(left / 1000));
    this.bar.style.transform = `scaleX(${Math.min(1, left / this.duration)})`;
    this.container.dataset.urgent = String(left <= 5000);
  }
}
