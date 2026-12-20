import {
	type APIAuditLogChange,
	type APIAuditLogChangeKeyCommunicationDisabledUntil,
	type APIAuditLogEntry,
	type APIContainerComponent,
	type APITextDisplayComponent,
	type APIUser,
	AuditLogEvent,
	ComponentType,
	type Snowflake,
	ThumbnailSize,
} from "@discordjs/core";
import { DiscordSnowflake } from "@sapphire/snowflake";
import { MAXIMUM_CASE_NUMBER } from "./constants.js";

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

const MAXIMUM_CHOICE_NAME_LENGTH = 100 as const;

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

export function formatUser(username: string | null, userId: Snowflake) {
	return `${username === null ? "" : `${inlineCode(username)} `}<@${userId}>`;
}

function timestamp(date: Date, style: "f" | "R") {
	return `<t:${Math.floor(date.getTime() / 1_000)}:${style}>`;
}

export interface CaseModerator {
	avatarURL?: string;
	name: string;
}

interface CaseOptions {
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

export function caseContainer({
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
}: CaseOptions): APIContainerComponent {
	const details = [`User: ${formatUser(username, userId)}`];

	if (timeoutEndsAt) {
		details.push(`Ends: ${timestamp(timeoutEndsAt, "R")}`);
	}

	if (autoModerationRuleName) {
		details.push(`AutoMod rule: ${autoModerationRuleName}`);
	}

	if (postId) {
		details.push(`Post: <#${postId}>`);
	}

	details.push(`Reason: ${reason ?? "_No reason provided._"}`);

	const heading: APITextDisplayComponent = {
		content: `### ${CASE_TYPE_NAMES[type]}\nModerator: ${moderator.name}`,
		type: ComponentType.TextDisplay,
	};

	return {
		accent_color: CASE_TYPE_COLOURS[type],
		components: [
			moderator.avatarURL === undefined
				? heading
				: {
						accessory: {
							media: { url: moderator.avatarURL },
							size: ThumbnailSize.Small,
							type: ComponentType.Thumbnail,
						},
						components: [heading],
						type: ComponentType.Section,
					},
			{ type: ComponentType.Separator },
			{ content: details.join("\n"), type: ComponentType.TextDisplay },
			{
				content: `-# #${caseNumber} | ${timestamp(createdAt, "f")} (${timestamp(createdAt, "R")})`,
				type: ComponentType.TextDisplay,
			},
		],
		type: ComponentType.Container,
	};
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
