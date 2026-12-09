CREATE TABLE `timeline_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`scope_key` text NOT NULL,
	`group_id` text,
	`author_id` text NOT NULL,
	`work_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`seconds` integer NOT NULL,
	`body` text NOT NULL,
	`mood` text DEFAULT 'note' NOT NULL,
	`spoiler` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `timeline_comments_scope` ON `timeline_comments` (`scope_key`);--> statement-breakpoint
CREATE INDEX `timeline_comments_author` ON `timeline_comments` (`author_id`);--> statement-breakpoint
CREATE INDEX `timeline_comments_group` ON `timeline_comments` (`group_id`);