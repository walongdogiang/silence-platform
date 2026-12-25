// Keeps the PC reachable for the phone (T-349): while Remote control is on and the PC runs on mains power, Windows must not
// sleep by itself, since nothing on the phone can wake it. On battery it sleeps as Windows is set. In main and not in the
// page, which may be reloaded. A closed lid or the Sleep button still win: no program can hold those back.

export class StayAwake {
  private phone = false;
  private battery: boolean;
  private on = false;

  /** `awake` is told only when the answer changes. */
  constructor(
    private readonly awake: (on: boolean) => void,
    battery = false,
  ) {
    this.battery = battery;
  }

  /** `remote.changed`, or the answer of `remote.status`. Anything else keeps what is known: a core that is down comes back. */
  remote(res: unknown): void {
    const enabled = (res as { enabled?: unknown } | null | undefined)?.enabled;
    if (typeof enabled !== "boolean") return;
    this.phone = enabled;
    this.tell();
  }

  onBattery(battery: boolean): void {
    this.battery = battery;
    this.tell();
  }

  private tell(): void {
    const on = this.phone && !this.battery;
    if (on === this.on) return;
    this.on = on;
    this.awake(on);
  }
}
