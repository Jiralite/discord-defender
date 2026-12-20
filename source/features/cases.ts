import { type APIGuildMember, type APIUser, MessageFlags, type Snowflake } from "@discordjs/core";
import {
	calculateUserDefaultAvatarIndex,
	DiscordAPIError,
	type ImageURLOptions,
} from "@discordjs/rest";
import { fetchUser } from "../caches/users.js";
import { type Case, database } from "../database.js";
import { client } from "../discord.js";
import pino from "../pino.js";
import {
	type AuditLogCase,
	caseContainer,
	type CaseModerator,
	formatUser,
	parseCaseNumber,
	userTag,
} from "../utility/cases.js";

const POSTING_RETRY_DELAY = 60_000 as const;

const MAXIMUM_AUTOCOMPLETE_CHOICES = 25 as const;

const AUTOMOD_AVATAR_URL = "https://discord.com/assets/d9bd8932f55dc4ba.gif" as const;

const AVATAR_FILE_NAME = "avatar.webp" as const;

const AVATAR_DOWNLOAD_SIZE = 128 as const;

const AVATAR_DOWNLOAD_TIMEOUT = 5_000 as const;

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

function avatarURL(
	guildId: Snowflake,
	user: APIUser,
	member: APIGuildMember | null,
	options?: Readonly<ImageURLOptions>,
) {
	if (member?.avatar) {
		return client.rest.cdn.guildMemberAvatar(guildId, user.id, member.avatar, options);
	}

	return user.avatar
		? client.rest.cdn.avatar(user.id, user.avatar, options)
		: client.rest.cdn.defaultAvatar(
				user.discriminator === "0"
					? calculateUserDefaultAvatarIndex(user.id)
					: Number(user.discriminator) % 5,
			);
}

async function downloadAvatar(url: string) {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(AVATAR_DOWNLOAD_TIMEOUT) });

		if (!response.ok) {
			throw new Error(`HTTP ${response.status}`);
		}

		return await response.bytes();
	} catch (error) {
		pino.warn({ error, url }, "Could not download an avatar.");
		return null;
	}
}

async function fetchMember(guildId: Snowflake, userId: Snowflake) {
	try {
		return await client.api.guilds.getMember(guildId, userId);
	} catch (error) {
		if (isClientError(error)) {
			return null;
		}

		throw error;
	}
}

async function caseModerator({
	auto_moderation_rule_name,
	guild_id,
	moderator_id,
}: Case): Promise<{ avatarDownloadURL: string | null; moderator: CaseModerator }> {
	if (moderator_id === null) {
		return {
			avatarDownloadURL: null,
			moderator:
				auto_moderation_rule_name === null
					? { name: "Unknown" }
					: { avatarURL: AUTOMOD_AVATAR_URL, name: "AutoMod" },
		};
	}

	const member = await fetchMember(guild_id, moderator_id);
	const user = member?.user ?? (await fetchUser(moderator_id));

	if (!user) {
		return { avatarDownloadURL: null, moderator: { name: formatUser(null, moderator_id) } };
	}

	return {
		avatarDownloadURL:
			member?.avatar || user.avatar
				? avatarURL(guild_id, user, member, { size: AVATAR_DOWNLOAD_SIZE })
				: null,
		moderator: {
			avatarURL: avatarURL(guild_id, user, member),
			name: formatUser(userTag(user), user.id),
		},
	};
}

function caseContainerFor(row: Case, moderator: CaseModerator) {
	return caseContainer({
		autoModerationRuleName: row.auto_moderation_rule_name,
		caseNumber: row.case_number,
		createdAt: row.created_at,
		moderator,
		postId: row.post_id,
		reason: row.reason,
		timeoutEndsAt: row.timeout_ends_at,
		type: row.type,
		userId: row.user_id,
		username: row.username,
	});
}

export async function renderCase(row: Case) {
	const { moderator } = await caseModerator(row);
	return caseContainerFor(row, moderator);
}

async function caseLogMessage(row: Case) {
	const { avatarDownloadURL, moderator } = await caseModerator(row);
	const avatar = avatarDownloadURL ? await downloadAvatar(avatarDownloadURL) : null;
	const files = avatar ? [{ data: avatar, name: AVATAR_FILE_NAME }] : [];

	return {
		allowed_mentions: {},
		attachments: files.map(({ name }, id) => ({ filename: name, id })),
		components: [
			caseContainerFor(
				row,
				avatar ? { ...moderator, avatarURL: `attachment://${AVATAR_FILE_NAME}` } : moderator,
			),
		],
		files,
	};
}

export function caseLogMessageURL({ guild_id, log_channel_id, log_message_id }: Case) {
	return log_channel_id && log_message_id
		? `https://discord.com/channels/${guild_id}/${log_channel_id}/${log_message_id}`
		: null;
}

function isClientError(error: unknown): error is DiscordAPIError {
	return error instanceof DiscordAPIError && error.status >= 400 && error.status < 500;
}

export async function refreshCaseLogMessage({
	case_number,
	guild_id,
	log_channel_id,
	log_message_id,
}: Case) {
	if (!(log_channel_id && log_message_id)) {
		return true;
	}

	const row = await database
		.selectFrom("cases")
		.selectAll()
		.where("guild_id", "=", guild_id)
		.where("case_number", "=", case_number)
		.executeTakeFirstOrThrow();

	const message = await caseLogMessage(row);

	try {
		await client.api.channels.editMessage(log_channel_id, log_message_id, message);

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
		const pendingCase = await database
			.selectFrom("cases")
			.selectAll()
			.where("guild_id", "=", guildId)
			.where("log_channel_id", "is not", null)
			.where("log_message_id", "is", null)
			.orderBy("case_number")
			.executeTakeFirst();

		if (!pendingCase?.log_channel_id) {
			return;
		}

		const channelId = pendingCase.log_channel_id;
		const message = await caseLogMessage(pendingCase);
		let messageId: Snowflake;

		try {
			({ id: messageId } = await client.api.channels.createMessage(channelId, {
				...message,
				flags: MessageFlags.IsComponentsV2,
			}));
		} catch (error) {
			if (!isClientError(error)) {
				throw error;
			}

			pino.warn(
				{ caseNumber: pendingCase.case_number, channelId, error, guildId },
				"Could not post cases.",
			);

			// Every case waiting for this channel would be refused too.
			await database
				.updateTable("cases")
				.set({ log_channel_id: null })
				.where("guild_id", "=", guildId)
				.where("log_channel_id", "=", channelId)
				.where("log_message_id", "is", null)
				.execute();

			continue;
		}

		const postedCase = await database
			.updateTable("cases")
			.set({ log_channel_id: channelId, log_message_id: messageId })
			.where("guild_id", "=", guildId)
			.where("case_number", "=", pendingCase.case_number)
			.returningAll()
			.executeTakeFirst();

		// /case edit cannot edit a message that is still being posted.
		if (
			postedCase &&
			(postedCase.reason !== pendingCase.reason || postedCase.post_id !== pendingCase.post_id)
		) {
			await refreshCaseLogMessage(postedCase);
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

export function schedulePosting(guildId: Snowflake, delay = 0) {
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
