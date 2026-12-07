CREATE TABLE `product_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scope` text NOT NULL,
	`product_id` text NOT NULL,
	`body` text NOT NULL,
	`author_name` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `product_notes_scope_product_idx` ON `product_notes` (`scope`,`product_id`);