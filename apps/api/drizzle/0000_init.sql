CREATE TABLE "alarm_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"alert_id" text NOT NULL,
	"device_id" text NOT NULL,
	"state" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alarms" (
	"alert_id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"type" text NOT NULL,
	"severity" text NOT NULL,
	"parameter" text NOT NULL,
	"operator" text,
	"threshold" double precision,
	"raised_at" timestamp with time zone,
	"raised_value" double precision,
	"raised_message" text,
	"cleared_at" timestamp with time zone,
	"cleared_value" double precision,
	"cleared_message" text,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" text,
	"acknowledgement_reason" text,
	"acknowledgement_comment" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commands" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "measurements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"patient_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scenario" text NOT NULL,
	"spo2" double precision,
	"temperature" double precision
);
--> statement-breakpoint
CREATE TABLE "monitors" (
	"device_id" text PRIMARY KEY NOT NULL,
	"patient_id" text NOT NULL,
	"scenario" text,
	"sending" boolean DEFAULT true NOT NULL,
	"spo2_enabled" boolean DEFAULT true NOT NULL,
	"temperature_enabled" boolean DEFAULT true NOT NULL,
	"thresholds" jsonb DEFAULT '[{"parameter":"spo2","operator":"lt","value":90},{"parameter":"temperature","operator":"lt","value":35},{"parameter":"temperature","operator":"gt","value":38.5}]'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rejected_messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"topic" text NOT NULL,
	"payload" text NOT NULL,
	"reason" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "alarm_events_alert_state_uq" ON "alarm_events" USING btree ("alert_id","state");--> statement-breakpoint
CREATE INDEX "alarm_events_device_time_idx" ON "alarm_events" USING btree ("device_id","occurred_at");--> statement-breakpoint
CREATE INDEX "alarms_device_raised_idx" ON "alarms" USING btree ("device_id","raised_at");--> statement-breakpoint
CREATE INDEX "alarms_raised_idx" ON "alarms" USING btree ("raised_at");--> statement-breakpoint
CREATE INDEX "commands_device_time_idx" ON "commands" USING btree ("device_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "measurements_device_time_sequence_uq" ON "measurements" USING btree ("device_id","measured_at","sequence");