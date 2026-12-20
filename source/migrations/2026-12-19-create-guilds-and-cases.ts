import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

export default {
	async up(database: Kysely<unknown>) {
		await database.schema
			.createTable("guilds")
			.addColumn("guild_id", "text", (column) => column.primaryKey())
			.addColumn("attachment_spam", "boolean", (column) => column.notNull().defaultTo(false))
			.addColumn("case_log", "boolean", (column) => column.notNull().defaultTo(false))
			.addColumn("case_log_channel_id", "text")
			.addColumn("case_count", "integer", (column) => column.notNull().defaultTo(0))
			.addColumn("last_audit_log_entry_id", "text")
			.execute();

		await database.schema
			.createTable("cases")
			.addColumn("guild_id", "text", (column) => column.notNull())
			.addColumn("case_number", "integer", (column) => column.notNull())
			.addColumn("audit_log_entry_id", "text", (column) => column.notNull().unique())
			.addColumn("type", "smallint", (column) => column.notNull())
			.addColumn("user_id", "text", (column) => column.notNull())
			.addColumn("username", "text")
			.addColumn("moderator_id", "text")
			.addColumn("auto_moderation_rule_name", "text")
			.addColumn("reason", "text")
			.addColumn("timeout_ends_at", "timestamptz")
			.addColumn("post_id", "text")
			.addColumn("log_channel_id", "text")
			.addColumn("log_message_id", "text")
			.addColumn("created_at", "timestamptz", (column) => column.notNull())
			.addPrimaryKeyConstraint("cases_pkey", ["guild_id", "case_number"])
			.execute();
	},
} as const satisfies Migration;
