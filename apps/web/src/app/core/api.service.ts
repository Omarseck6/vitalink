import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type {
  AcknowledgeRequest,
  Alarm,
  Command,
  CommandLog,
  Gaps,
  Health,
  MeasurementPage,
  Monitor,
  MonitorConfig,
  Page,
  Series,
} from './api.types';

type Query = Record<string, string | number | undefined>;

function params(query: Query): HttpParams {
  let result = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) result = result.set(key, String(value));
  }
  return result;
}

/** Typed client of the VitaLink REST API (proxied to the NestJS API in development). */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  health(): Observable<Health> {
    return this.http.get<Health>('/api/health');
  }

  monitors(): Observable<Monitor[]> {
    return this.http.get<Monitor[]>('/api/monitors');
  }

  monitor(deviceId: string): Observable<Monitor> {
    return this.http.get<Monitor>(`/api/monitors/${encodeURIComponent(deviceId)}`);
  }

  measurements(deviceId: string, query: { from?: string; to?: string; limit?: number; cursor?: string }) {
    return this.http.get<MeasurementPage>(`/api/monitors/${encodeURIComponent(deviceId)}/measurements`, {
      params: params(query),
    });
  }

  series(deviceId: string, query: { from: string; to: string; bucketSeconds: number }): Observable<Series> {
    return this.http.get<Series>(`/api/monitors/${encodeURIComponent(deviceId)}/series`, { params: params(query) });
  }

  gaps(deviceId: string, query: { from: string; to: string }): Observable<Gaps> {
    return this.http.get<Gaps>(`/api/monitors/${encodeURIComponent(deviceId)}/gaps`, { params: params(query) });
  }

  commands(deviceId: string): Observable<CommandLog[]> {
    return this.http.get<CommandLog[]>(`/api/monitors/${encodeURIComponent(deviceId)}/commands`);
  }

  alarms(query: { status?: 'active' | 'cleared' | 'all'; deviceId?: string; limit?: number; cursor?: string }) {
    return this.http.get<Page<Alarm>>('/api/alarms', { params: params(query) });
  }

  acknowledge(alertId: string, body: AcknowledgeRequest): Observable<Alarm> {
    return this.http.post<Alarm>(`/api/alarms/${encodeURIComponent(alertId)}/acknowledgement`, body);
  }

  sendCommand(deviceId: string, command: Command): Observable<MonitorConfig> {
    return this.http.post<MonitorConfig>(`/api/monitors/${encodeURIComponent(deviceId)}/commands`, command);
  }
}
