CREATE TABLE "teams_user_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"tenant_id" varchar(64) NOT NULL,
	"teams_user_id" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "teams_user_links" ADD CONSTRAINT "teams_user_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "teams_user_links_user_idx" ON "teams_user_links" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_user_links_teams_idx" ON "teams_user_links" USING btree ("tenant_id","teams_user_id");