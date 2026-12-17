import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { catchError, throwError } from 'rxjs';

/** The only error text users ever see (required wording). */
export const GENERIC_ERROR_MESSAGE = 'Un incident est survenu, réessayez plus tard ou contactez le support.';

/**
 * Shows the generic error message in a toast. Technical details go to the console
 * (with the API correlation id), never to the screen.
 */
@Injectable({ providedIn: 'root' })
export class ErrorNotifier {
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  readonly visible = signal(false);

  notify(details?: unknown): void {
    if (details !== undefined) console.error('[VitaLink]', details);
    this.visible.set(true);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.visible.set(false), 8000);
  }

  dismiss(): void {
    clearTimeout(this.hideTimer);
    this.visible.set(false);
  }
}

/** Logs every failed API call with its correlation id; callers decide what to show. */
export const errorLoggingInterceptor: HttpInterceptorFn = (req, next) =>
  next(req).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse) {
        const body = error.error as { correlationId?: string } | null;
        console.error(`[VitaLink] ${req.method} ${req.urlWithParams} failed: ${error.status}`, {
          correlationId: body?.correlationId,
          body: error.error,
        });
      }
      return throwError(() => error);
    }),
  );

/** For actions triggered by the user (commands, acknowledgement): report through the toast. */
export function useErrorNotifier(): (error: unknown) => void {
  const notifier = inject(ErrorNotifier);
  return (error) => notifier.notify(error instanceof HttpErrorResponse ? undefined : error);
}
