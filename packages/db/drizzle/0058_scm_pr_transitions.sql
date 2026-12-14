ALTER TABLE "scm_repositories" ADD COLUMN "pr_opened_transition" varchar(100);--> statement-breakpoint
ALTER TABLE "scm_repositories" ADD COLUMN "pr_merged_transition" varchar(100);