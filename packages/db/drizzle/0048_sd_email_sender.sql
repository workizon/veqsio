CREATE TABLE "sd_email_routes" (
	"id" serial PRIMARY KEY NOT NULL,
	"service_desk_id" integer NOT NULL,
	"address" varchar(320) NOT NULL,
	"request_type_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_queue" ADD COLUMN "service_desk_id" integer;--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "from_address" varchar(320);--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "from_name" varchar(200);--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "smtp_host" varchar(255);--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "smtp_port" integer DEFAULT 587;--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "smtp_tls" boolean;--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "smtp_user" varchar(320);--> statement-breakpoint
ALTER TABLE "sd_email_channels" ADD COLUMN "smtp_password_encrypted" text;--> statement-breakpoint
ALTER TABLE "sd_email_routes" ADD CONSTRAINT "sd_email_routes_service_desk_id_service_desks_id_fk" FOREIGN KEY ("service_desk_id") REFERENCES "public"."service_desks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sd_email_routes" ADD CONSTRAINT "sd_email_routes_request_type_id_request_types_id_fk" FOREIGN KEY ("request_type_id") REFERENCES "public"."request_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sd_email_routes_uniq" ON "sd_email_routes" USING btree ("service_desk_id","address");--> statement-breakpoint
ALTER TABLE "email_queue" ADD CONSTRAINT "email_queue_service_desk_id_service_desks_id_fk" FOREIGN KEY ("service_desk_id") REFERENCES "public"."service_desks"("id") ON DELETE set null ON UPDATE no action;