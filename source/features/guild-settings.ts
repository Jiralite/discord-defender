import type { Snowflake } from "@discordjs/core";
import { DiscordSnowflake } from "@sapphire/snowflake";
import { database } from "../database.js";

export async function isAttachmentSpamEnabled(guildId: Snowflake): Promise<boolean> {
	const guildSettings = await database
		.selectFrom("guilds")
		.select("attachment_spam")
		.where("guild_id", "=", guildId)
		.executeTakeFirst();

	return Boolean(guildSettings?.attachment_spam);
}

export async function setAttachmentSpamEnabled(guildId: Snowflake, enabled: boolean) {
	await database
		.insertInto("guilds")
		.values({ guild_id: guildId, attachment_spam: enabled })
		.onConflict((onConflict) =>
			onConflict.column("guild_id").doUpdateSet({ attachment_spam: enabled }),
		)
		.execute();
}

export async function getCaseSettings(guildId: Snowflake) {
	return database
		.selectFrom("guilds")
		.select(["case_log_channel_id", "last_audit_log_entry_id"])
		.where("guild_id", "=", guildId)
		.where("case_log", "=", true)
		.executeTakeFirst();
}

export async function getGuildSettings(guildId: Snowflake) {
	const guildSettings = await database
		.selectFrom("guilds")
		.select(["attachment_spam", "case_log", "case_log_channel_id"])
		.where("guild_id", "=", guildId)
		.executeTakeFirst();

	return guildSettings ?? { attachment_spam: false, case_log: false, case_log_channel_id: null };
}

export async function setCaseLogChannelId(guildId: Snowflake, channelId: Snowflake) {
	await database
		.insertInto("guilds")
		.values({ guild_id: guildId, case_log_channel_id: channelId })
		.onConflict((onConflict) =>
			onConflict.column("guild_id").doUpdateSet({ case_log_channel_id: channelId }),
		)
		.execute();
}

export async function enableCases(guildId: Snowflake, channelId: Snowflake) {
	await database.transaction().execute(async (transaction) => {
		await transaction
			.insertInto("guilds")
			.values({
				guild_id: guildId,
				case_log: true,
				case_log_channel_id: channelId,
				last_audit_log_entry_id: String(DiscordSnowflake.generate()),
			})
			.onConflict((onConflict) =>
				onConflict.column("guild_id").doUpdateSet((expression) => ({
					case_log: true,
					case_log_channel_id: expression.ref("excluded.case_log_channel_id"),
					last_audit_log_entry_id: expression.fn.coalesce(
						"guilds.last_audit_log_entry_id",
						"excluded.last_audit_log_entry_id",
					),
				})),
			)
			.execute();

		await transaction
			.updateTable("cases")
			.set({ log_channel_id: channelId })
			.where("guild_id", "=", guildId)
			.where("log_message_id", "is", null)
			.execute();
	});
}

export async function disableCases(guildId: Snowflake) {
	await database.transaction().execute(async (transaction) => {
		await transaction
			.updateTable("guilds")
			.set({ case_log: false, last_audit_log_entry_id: null })
			.where("guild_id", "=", guildId)
			.execute();

		await transaction
			.updateTable("cases")
			.set({ log_channel_id: null })
			.where("guild_id", "=", guildId)
			.where("log_message_id", "is", null)
			.execute();
	});
}

export async function initializeLastAuditLogEntryId(guildId: Snowflake) {
	await database
		.updateTable("guilds")
		.set({ last_audit_log_entry_id: String(DiscordSnowflake.generate()) })
		.where("guild_id", "=", guildId)
		.where("case_log", "=", true)
		.where("last_audit_log_entry_id", "is", null)
		.execute();
}

export async function advanceLastAuditLogEntryId(guildId: Snowflake, auditLogEntryId: Snowflake) {
	await database
		.updateTable("guilds")
		.set({ last_audit_log_entry_id: auditLogEntryId })
		.where("guild_id", "=", guildId)
		.where("case_log", "=", true)
		.where((expression) =>
			expression(
				expression.cast("last_audit_log_entry_id", "numeric"),
				"<",
				expression.cast(expression.val(auditLogEntryId), "numeric"),
			),
		)
		.execute();
}

export async function clearLastAuditLogEntryId(guildId: Snowflake) {
	await database
		.updateTable("guilds")
		.set({ last_audit_log_entry_id: null })
		.where("guild_id", "=", guildId)
		.execute();
}
