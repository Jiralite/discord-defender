import { type Generated, Kysely, PostgresDialect, type Selectable } from "kysely";
import { type Migration, Migrator } from "kysely/migration";
import { Pool } from "pg";
import createGuildsAndCases from "./migrations/2026-12-19-create-guilds-and-cases.js";
import addMemberLog from "./migrations/2026-12-23-add-member-log.js";
import pino from "./pino.js";
import type { CaseType } from "./utility/cases.js";
import { DATABASE_URL } from "./utility/configuration.js";

interface Database {
	cases: CasesTable;
	guilds: GuildsTable;
}

interface GuildsTable {
	guild_id: string;
	attachment_spam: Generated<boolean>;
	case_log: Generated<boolean>;
	case_log_channel_id: string | null;
	case_count: Generated<number>;
	last_audit_log_entry_id: string | null;
	member_log: Generated<boolean>;
	member_log_channel_id: string | null;
	member_log_hyperlink: string | null;
}

interface CasesTable {
	guild_id: string;
	case_number: number;
	audit_log_entry_id: string;
	type: CaseType;
	user_id: string;
	username: string | null;
	moderator_id: string | null;
	auto_moderation_rule_name: string | null;
	reason: string | null;
	timeout_ends_at: Date | null;
	post_id: string | null;
	log_channel_id: string | null;
	log_message_id: string | null;
	created_at: Date;
}

export type Case = Selectable<CasesTable>;

const pool = new Pool({ connectionString: DATABASE_URL });

pool.on("error", (error) => {
	pino.error(error, "An idle database connection failed.");
});

export const database = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });

const MIGRATIONS = {
	"2026-12-19-create-guilds-and-cases": createGuildsAndCases,
	"2026-12-23-add-member-log": addMemberLog,
} as const satisfies Readonly<Record<string, Migration>>;

export async function migrateToLatest() {
	const { error, results } = await new Migrator({
		db: database,
		provider: { getMigrations: async () => MIGRATIONS },
	}).migrateToLatest();

	if (error) {
		throw error;
	}

	for (const { migrationName } of results ?? []) {
		pino.info({ migrationName }, "Applied a database migration.");
	}
}
