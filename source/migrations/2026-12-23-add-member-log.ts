import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

export default {
	async up(database: Kysely<unknown>) {
		await database.schema
			.alterTable("guilds")
			.addColumn("member_log", "boolean", (column) => column.notNull().defaultTo(false))
			.addColumn("member_log_channel_id", "text")
			.addColumn("member_log_hyperlink", "text")
			.execute();
	},
} as const satisfies Migration;
