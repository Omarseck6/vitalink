import { Injectable, type OnDestroy, signal } from '@angular/core';

/** Current time, refreshed every second: drives "il y a 3 s", alarm durations and staleness. */
@Injectable({ providedIn: 'root' })
export class Clock implements OnDestroy {
  private readonly timer = setInterval(() => this.now.set(Date.now()), 1000);
  readonly now = signal(Date.now());

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }
}
