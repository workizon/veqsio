CREATE TABLE "page_restrictions" (
	"id" serial PRIMARY KEY NOT NULL,
	"page_id" integer NOT NULL,
	"kind" varchar(8) NOT NULL,
	"subject_type" varchar(8) NOT NULL,
	"subject_id" integer NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page_restrictions" ADD CONSTRAINT "page_restrictions_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_restrictions" ADD CONSTRAINT "page_restrictions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "page_restrictions_uniq" ON "page_restrictions" USING btree ("page_id","kind","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "page_restrictions_subject_idx" ON "page_restrictions" USING btree ("subject_type","subject_id");