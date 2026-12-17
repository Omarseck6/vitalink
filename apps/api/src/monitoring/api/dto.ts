import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';

export class MeasurementsQuery {
  /** ISO 8601, default: 15 minutes before `to` */
  @IsOptional() @IsISO8601() from?: string;
  /** ISO 8601, default: now */
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
  /** Opaque cursor returned as nextCursor by the previous page */
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
}

export class SeriesQuery {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  /** Bucket size in seconds (1 to 3600), default 1 */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3600) bucketSeconds?: number;
}

export class AlarmsQuery {
  @IsOptional() @IsIn(['active', 'cleared', 'all']) status?: 'active' | 'cleared' | 'all';
  @IsOptional() @IsString() @MaxLength(64) deviceId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @IsString() @MaxLength(300) cursor?: string;
}

export class AcknowledgeAlarmBody {
  /** Who acknowledges: name or staff id of the caregiver */
  @IsString() @Length(2, 80) acknowledgedBy!: string;
  /** Mandatory reason */
  @IsString() @Length(2, 200) reason!: string;
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}

/** Time range from optional query values, rejecting reversed ranges. */
export function timeRange(from: string | undefined, to: string | undefined, defaultSpanMs: number) {
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getTime() - defaultSpanMs);
  if (start >= end) throw new BadRequestException('`from` must be before `to`');
  return { from: start, to: end };
}

/** Cursors are opaque to clients: base64url-encoded JSON. */
export function encodeCursor(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function decodeCursor<T>(cursor: string | undefined, validate: (value: unknown) => T | null): T | null {
  if (!cursor) return null;
  try {
    const decoded = validate(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
    if (decoded) return decoded;
  } catch {
    // fall through
  }
  throw new BadRequestException('Invalid cursor');
}
