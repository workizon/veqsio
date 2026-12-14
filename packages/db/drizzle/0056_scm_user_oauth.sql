CREATE TABLE "scm_oauth_apps" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" varchar(20) NOT NULL,
	"base_url" text DEFAULT '' NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_enc" text NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "user_scm_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"provider" varchar(20) NOT NULL,
	"base_url" text DEFAULT '' NOT NULL,
	"kind" varchar(10) DEFAULT 'oauth' NOT NULL,
	"token_enc" text NOT NULL,
	"refresh_enc" text,
	"expires_at" timestamp with time zone,
	"account_name" varchar(255),
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "scm_oauth_apps" ADD CONSTRAINT "scm_oauth_apps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_scm_tokens" ADD CONSTRAINT "user_scm_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scm_oauth_apps_provider_base_idx" ON "scm_oauth_apps" USING btree ("provider","base_url");--> statement-breakpoint
CREATE UNIQUE INDEX "user_scm_tokens_user_provider_base_idx" ON "user_scm_tokens" USING btree ("user_id","provider","base_url");