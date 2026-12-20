import {
	type APIAuditLogChange,
	type APIAuditLogChangeKeyCommunicationDisabledUntil,
	type APIAuditLogEntry,
	type APIEmbed,
	type APIUser,
	AuditLogEvent,
	type Snowflake,
} from "@discordjs/core";
import { DiscordSnowflake } from "@sapphire/snowflake";
import { MAXIMUM_CASE_NUMBER, MAXIMUM_REASON_LENGTH } from "./constants.js";

export enum CaseType {
	Ban = 0,
	Unban = 1,
	Kick = 2,
	Timeout = 3,
}

const CASE_TYPE_NAMES = {
	[CaseType.Ban]: "Ban",
	[CaseType.Unban]: "Unban",
	[CaseType.Kick]: "Kick",
	[CaseType.Timeout]: "Timeout",
} as const satisfies Readonly<Record<CaseType, string>>;

const CASE_TYPE_COLOURS = {
	[CaseType.Ban]: 0xb81e1e,
	[CaseType.Unban]: 0x4ebe84,
	[CaseType.Kick]: 0xe97933,
	[CaseType.Timeout]: 0x448ed4,
} as const satisfies Readonly<Record<CaseType, number>>;

export const CASE_AUDIT_LOG_EVENTS = [
	AuditLogEvent.MemberKick,
	AuditLogEvent.MemberBanAdd,
	AuditLogEvent.MemberBanRemove,
	AuditLogEvent.MemberUpdate,
	AuditLogEvent.AutoModerationUserCommunicationDisabled,
] as const satisfies readonly AuditLogEvent[];

export const MAXIMUM_EMBEDS_PER_MESSAGE = 10 as const;

const MAXIMUM_EMBED_LENGTH_PER_MESSAGE = 6_000 as const;

const MAXIMUM_CHOICE_NAME_LENGTH = 100 as const;

/**
 * A legacy tag (37 characters), a space, and a snowflake (20 digits) in brackets.
 */
const MAXIMUM_MODERATOR_NAME_LENGTH = 60 as const;

const MAXIMUM_SNOWFLAKE = "18446744073709551615" as const;

export interface AuditLogCase {
	readonly autoModerationRuleName: string | null;
	readonly createdAt: Date;
	readonly moderatorId: Snowflake | null;
	readonly reason: string | null;
	readonly timeoutEndsAt: Date | null;
	readonly type: CaseType;
	readonly userId: Snowflake;
}

function isCommunicationDisabledUntilChange(
	change: APIAuditLogChange,
): change is APIAuditLogChangeKeyCommunicationDisabledUntil {
	return change.key === "communication_disabled_until";
}

export function caseFromAuditLogEntry(entry: APIAuditLogEntry): AuditLogCase | null {
	const userId = entry.target_id;

	if (!userId) {
		return null;
	}

	const auditLogCase = {
		autoModerationRuleName: null,
		createdAt: new Date(DiscordSnowflake.timestampFrom(entry.id)),
		moderatorId: entry.user_id,
		reason: entry.reason ?? null,
		timeoutEndsAt: null,
		userId,
	};

	switch (entry.action_type) {
		case AuditLogEvent.MemberBanAdd: {
			return { ...auditLogCase, type: CaseType.Ban };
		}
		case AuditLogEvent.MemberBanRemove: {
			return { ...auditLogCase, type: CaseType.Unban };
		}
		case AuditLogEvent.MemberKick: {
			if (entry.options?.integration_type) {
				return null;
			}

			return { ...auditLogCase, type: CaseType.Kick };
		}
		case AuditLogEvent.MemberUpdate: {
			const endsAt = entry.changes?.find(isCommunicationDisabledUntilChange)?.new_value;

			if (!endsAt) {
				return null;
			}

			const timeoutEndsAt = new Date(endsAt);

			if (Number.isNaN(timeoutEndsAt.getTime())) {
				return null;
			}

			return { ...auditLogCase, timeoutEndsAt, type: CaseType.Timeout };
		}
		case AuditLogEvent.AutoModerationUserCommunicationDisabled: {
			// AutoMod is the moderator.
			return {
				...auditLogCase,
				autoModerationRuleName: entry.options?.auto_moderation_rule_name ?? null,
				moderatorId: null,
				type: CaseType.Timeout,
			};
		}
		default: {
			return null;
		}
	}
}

export function userTag(user: Pick<APIUser, "discriminator" | "username">) {
	return user.discriminator === "0" ? user.username : `${user.username}#${user.discriminator}`;
}

function inlineCode(text: string) {
	return text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``;
}

export interface CaseModerator {
	iconURL?: string;
	name: string;
}

export interface CaseEmbedOptions {
	autoModerationRuleName: string | null;
	caseNumber: number;
	createdAt: Date;
	moderator: CaseModerator;
	postId: Snowflake | null;
	reason: string | null;
	timeoutEndsAt: Date | null;
	type: CaseType;
	userId: Snowflake;
	username: string | null;
}

export function caseEmbed({
	autoModerationRuleName,
	caseNumber,
	createdAt,
	moderator,
	postId,
	reason,
	timeoutEndsAt,
	type,
	userId,
	username,
}: CaseEmbedOptions): APIEmbed {
	const description = [
		`User: ${username === null ? "" : `${inlineCode(username)} `}<@${userId}>`,
		`Type: ${CASE_TYPE_NAMES[type]}`,
	];

	if (timeoutEndsAt) {
		description.push(`Ends: <t:${Math.floor(timeoutEndsAt.getTime() / 1_000)}:R>`);
	}

	if (autoModerationRuleName) {
		description.push(`AutoMod rule: ${autoModerationRuleName}`);
	}

	if (postId) {
		description.push(`Post: <#${postId}>`);
	}

	description.push(`Reason: ${reason ?? "_No reason provided._"}`);

	return {
		author:
			moderator.iconURL === undefined
				? { name: moderator.name }
				: { icon_url: moderator.iconURL, name: moderator.name },
		color: CASE_TYPE_COLOURS[type],
		description: description.join("\n"),
		footer: { text: `#${caseNumber}` },
		timestamp: createdAt.toISOString(),
	};
}

function embedLength({ author, description, fields, footer, title }: APIEmbed) {
	return (
		(title?.length ?? 0) +
		(description?.length ?? 0) +
		(footer?.text.length ?? 0) +
		(author?.name.length ?? 0) +
		(fields ?? []).reduce((length, field) => length + field.name.length + field.value.length, 0)
	);
}

export function caseEmbedMaximumLength(options: Omit<CaseEmbedOptions, "moderator">) {
	return embedLength(
		caseEmbed({
			...options,
			moderator: { name: "x".repeat(MAXIMUM_MODERATOR_NAME_LENGTH) },
			postId: MAXIMUM_SNOWFLAKE,
			reason: "x".repeat(MAXIMUM_REASON_LENGTH),
		}),
	);
}

export function embedsPerMessage(lengths: readonly number[]) {
	let total = 0;
	let count = 0;

	for (const length of lengths.slice(0, MAXIMUM_EMBEDS_PER_MESSAGE)) {
		if (count > 0 && total + length > MAXIMUM_EMBED_LENGTH_PER_MESSAGE) {
			break;
		}

		total += length;
		count += 1;
	}

	return count;
}

export function parseCaseNumber(input: string) {
	const trimmed = input.trim();
	const digits = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;

	if (!/^\d+$/.test(digits)) {
		return null;
	}

	const caseNumber = Number(digits);
	return caseNumber >= 1 && caseNumber <= MAXIMUM_CASE_NUMBER ? caseNumber : null;
}

export function caseChoiceName({
	caseNumber,
	reason,
	type,
	userId,
	username,
}: {
	caseNumber: number;
	reason: string | null;
	type: CaseType;
	userId: Snowflake;
	username: string | null;
}) {
	const name = `#${caseNumber} [${CASE_TYPE_NAMES[type]}] ${username ?? userId}${reason ? `: ${reason.replaceAll(/\s+/g, " ")}` : ""}`;

	if (name.length <= MAXIMUM_CHOICE_NAME_LENGTH) {
		return name;
	}

	// Cutting through an emoji leaves half of it.
	const truncated = name.slice(0, MAXIMUM_CHOICE_NAME_LENGTH - 1);
	return `${truncated.isWellFormed() ? truncated : truncated.slice(0, -1)}…`;
}
