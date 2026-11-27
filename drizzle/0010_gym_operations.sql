CREATE TABLE `gym_operations` (
	`member_id` text NOT NULL,
	`operation_id` text NOT NULL,
	`payload_hash` text NOT NULL,
	`result_json` text NOT NULL,
	`http_status` integer NOT NULL,
	PRIMARY KEY(`member_id`, `operation_id`),
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
