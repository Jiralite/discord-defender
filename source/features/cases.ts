import type { APIUser, Snowflake } from "@discordjs/core";
import { calculateUserDefaultAvatarIndex, DiscordAPIError } from "@discordjs/rest";
import { fetchUser } from "../caches/users.js";
import { type Case, database } from "../database.js";
import { client } from "../discord.js";
import pino from "../pino.js";
import {
	type AuditLogCase,
	caseEmbed,
	caseEmbedMaximumLength,
	type CaseEmbedOptions,
	type CaseModerator,
	embedsPerMessage,
	MAXIMUM_EMBEDS_PER_MESSAGE,
	parseCaseNumber,
	userTag,
} from "../utility/cases.js";

/**
 * Waiting a moment lets a burst of cases, such as from a bulk ban, share messages.
 */
const POSTING_DELAY = 1_000 as const;

const POSTING_RETRY_DELAY = 60_000 as const;

const MAXIMUM_AUTOCOMPLETE_CHOICES = 25 as const;

interface PostingSchedule {
	readonly dueAt: number;
	readonly timeout: NodeJS.Timeout;
}

const postingGuildIds = new Set<Snowflake>();

const repostingGuildIds = new Set<Snowflake>();

const postingSchedules = new Map<Snowflake, PostingSchedule>();

interface NewCase extends AuditLogCase {
	auditLogEntryId: Snowflake;
	guildId: Snowflake;
	username: string | null;
}

export async function createCase({
	auditLogEntryId,
	autoModerationRuleName,
	createdAt,
	guildId,
	moderatorId,
	reason,
	timeoutEndsAt,
	type,
	userId,
	username,
}: NewCase) {
	return database.transaction().execute(async (transaction) => {
		// Locking the row gives out case numbers one at a time, and stops /configuration changing
		// the settings before the case is saved.
		const settings = await transaction
			.selectFrom("guilds")
			.select(["case_log", "case_log_channel_id"])
			.where("guild_id", "=", guildId)
			.forUpdate()
			.executeTakeFirst();

		if (!settings?.case_log) {
			return false;
		}

		const existingCase = await transaction
			.selectFrom("cases")
			.select("case_number")
			.where("audit_log_entry_id", "=", auditLogEntryId)
			.executeTakeFirst();

		if (existingCase) {
			return false;
		}

		const { case_count } = await transaction
			.updateTable("guilds")
			.set((expression) => ({ case_count: expression("case_count", "+", 1) }))
			.where("guild_id", "=", guildId)
			.returning("case_count")
			.executeTakeFirstOrThrow();

		await transaction
			.insertInto("cases")
			.values({
				guild_id: guildId,
				case_number: case_count,
				audit_log_entry_id: auditLogEntryId,
				type,
				user_id: userId,
				username,
				moderator_id: moderatorId,
				auto_moderation_rule_name: autoModerationRuleName,
				reason,
				timeout_ends_at: timeoutEndsAt,
				log_channel_id: settings.case_log_channel_id,
				created_at: createdAt,
			})
			.execute();

		return true;
	});
}

export async function getCase(guildId: Snowflake, caseNumber: number) {
	return database
		.selectFrom("cases")
		.selectAll()
		.where("guild_id", "=", guildId)
		.where("case_number", "=", caseNumber)
		.executeTakeFirst();
}

export async function searchCases(guildId: Snowflake, query: string) {
	const trimmedQuery = query.trim();
	const caseNumber = parseCaseNumber(trimmedQuery);

	let search = database
		.selectFrom("cases")
		.select(["case_number", "reason", "type", "user_id", "username"])
		.where("guild_id", "=", guildId);

	if (trimmedQuery.length > 0) {
		const pattern = `%${trimmedQuery.replaceAll(/[%\\_]/g, String.raw`\$&`)}%`;

		search = search.where((expression) =>
			expression.or([
				expression("user_id", "=", trimmedQuery),
				expression("moderator_id", "=", trimmedQuery),
				expression("post_id", "=", trimmedQuery),
				expression("username", "ilike", pattern),
				expression("reason", "ilike", pattern),
				...(caseNumber === null ? [] : [expression("case_number", "=", caseNumber)]),
			]),
		);
	}

	if (caseNumber !== null) {
		search = search.orderBy((expression) => expression("case_number", "=", caseNumber), "desc");
	}

	return search.orderBy("case_number", "desc").limit(MAXIMUM_AUTOCOMPLETE_CHOICES).execute();
}

export async function updateCase(
	guildId: Snowflake,
	caseNumber: number,
	{ postId, reason }: { postId: Snowflake | undefined; reason: string | undefined },
) {
	return database
		.updateTable("cases")
		.set({
			...(postId === undefined ? {} : { post_id: postId }),
			...(reason === undefined ? {} : { reason }),
		})
		.where("guild_id", "=", guildId)
		.where("case_number", "=", caseNumber)
		.returningAll()
		.executeTakeFirst();
}

function avatarURL(user: APIUser) {
	if (user.avatar) {
		return client.rest.cdn.avatar(user.id, user.avatar);
	}

	return client.rest.cdn.defaultAvatar(
		user.discriminator === "0"
			? calculateUserDefaultAvatarIndex(user.id)
			: Number(user.discriminator) % 5,
	);
}

async function caseModerator({
	auto_moderation_rule_name,
	moderator_id,
}: Case): Promise<CaseModerator> {
	if (moderator_id === null) {
		return { name: auto_moderation_rule_name === null ? "Unknown moderator" : "AutoMod" };
	}

	const user = await fetchUser(moderator_id);

	if (!user) {
		return { name: moderator_id };
	}

	return { iconURL: avatarURL(user), name: `${userTag(user)} (${user.id})` };
}

function caseEmbedOptions(row: Case): Omit<CaseEmbedOptions, "moderator"> {
	return {
		autoModerationRuleName: row.auto_moderation_rule_name,
		caseNumber: row.case_number,
		createdAt: row.created_at,
		postId: row.post_id,
		reason: row.reason,
		timeoutEndsAt: row.timeout_ends_at,
		type: row.type,
		userId: row.user_id,
		username: row.username,
	};
}

export async function renderCase(row: Case) {
	return caseEmbed({ ...caseEmbedOptions(row), moderator: await caseModerator(row) });
}

export function caseLogMessageURL({ guild_id, log_channel_id, log_message_id }: Case) {
	return log_channel_id && log_message_id
		? `https://discord.com/channels/${guild_id}/${log_channel_id}/${log_message_id}`
		: null;
}

function isClientError(error: unknown): error is DiscordAPIError {
	return error instanceof DiscordAPIError && error.status >= 400 && error.status < 500;
}

export async function refreshCaseLogMessage({ guild_id, log_channel_id, log_message_id }: Case) {
	if (!(log_channel_id && log_message_id)) {
		return true;
	}

	const cases = await database
		.selectFrom("cases")
		.selectAll()
		.where("guild_id", "=", guild_id)
		.where("log_message_id", "=", log_message_id)
		.orderBy("case_number")
		.execute();

	const embeds = await Promise.all(cases.map(renderCase));

	try {
		await client.api.channels.editMessage(log_channel_id, log_message_id, { embeds });

		return true;
	} catch (error) {
		if (!isClientError(error)) {
			throw error;
		}

		pino.warn(
			{ channelId: log_channel_id, error, guildId: guild_id, messageId: log_message_id },
			"Could not edit a case log message.",
		);

		return false;
	}
}

async function postPendingCases(guildId: Snowflake) {
	for (;;) {
		const pendingCases = await database
			.selectFrom("cases")
			.selectAll()
			.where("guild_id", "=", guildId)
			.where("log_channel_id", "is not", null)
			.where("log_message_id", "is", null)
			.orderBy("case_number")
			.limit(MAXIMUM_EMBEDS_PER_MESSAGE)
			.execute();

		const channelId = pendingCases[0]?.log_channel_id;

		if (!channelId) {
			return;
		}

		const otherChannelIndex = pendingCases.findIndex(
			({ log_channel_id }) => log_channel_id !== channelId,
		);

		const channelCases =
			otherChannelIndex === -1 ? pendingCases : pendingCases.slice(0, otherChannelIndex);

		const cases = channelCases.slice(
			0,
			embedsPerMessage(channelCases.map((row) => caseEmbedMaximumLength(caseEmbedOptions(row)))),
		);

		const caseNumbers = cases.map(({ case_number }) => case_number);
		const embeds = await Promise.all(cases.map(renderCase));
		let messageId: Snowflake;

		try {
			({ id: messageId } = await client.api.channels.createMessage(channelId, { embeds }));
		} catch (error) {
			if (!isClientError(error)) {
				throw error;
			}

			pino.warn({ caseNumbers, channelId, error, guildId }, "Could not post cases.");

			await database
				.updateTable("cases")
				.set({ log_channel_id: null })
				.where("guild_id", "=", guildId)
				.where("case_number", "in", caseNumbers)
				.where("log_channel_id", "=", channelId)
				.execute();

			continue;
		}

		const postedCases = await database
			.updateTable("cases")
			.set({ log_channel_id: channelId, log_message_id: messageId })
			.where("guild_id", "=", guildId)
			.where("case_number", "in", caseNumbers)
			.returningAll()
			.execute();

		// /case edit cannot edit a message that is still being posted.
		const editedCase = postedCases.find((postedCase) => {
			const renderedCase = cases.find(({ case_number }) => case_number === postedCase.case_number);
			return (
				renderedCase?.reason !== postedCase.reason || renderedCase.post_id !== postedCase.post_id
			);
		});

		if (editedCase) {
			await refreshCaseLogMessage(editedCase);
		}
	}
}

function postCases(guildId: Snowflake) {
	postingGuildIds.add(guildId);

	void postPendingCases(guildId)
		.then(
			() => false,
			(error: unknown) => {
				pino.error({ error, guildId }, "Failed to post cases.");
				return true;
			},
		)
		.then((failed) => {
			postingGuildIds.delete(guildId);

			if (failed) {
				schedulePosting(guildId, POSTING_RETRY_DELAY);
			}

			if (repostingGuildIds.delete(guildId)) {
				schedulePosting(guildId);
			}
		});
}

export function schedulePosting(guildId: Snowflake, delay: number = POSTING_DELAY) {
	if (postingGuildIds.has(guildId)) {
		repostingGuildIds.add(guildId);
		return;
	}

	const dueAt = Date.now() + delay;
	const schedule = postingSchedules.get(guildId);

	if (schedule && schedule.dueAt <= dueAt) {
		return;
	}

	clearTimeout(schedule?.timeout);

	postingSchedules.set(guildId, {
		dueAt,
		timeout: setTimeout(() => {
			postingSchedules.delete(guildId);
			postCases(guildId);
		}, delay),
	});
}
