CREATE TABLE `machines` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`muscle` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'available' NOT NULL
);
