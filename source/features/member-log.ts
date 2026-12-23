import {
	type APIGuildMember,
	type APIUser,
	ComponentType,
	type GatewayGuildMemberAddDispatchData,
	type GatewayGuildMemberRemoveDispatchData,
	MessageFlags,
	type Snowflake,
	ThumbnailSize,
} from "@discordjs/core";
import { DiscordSnowflake } from "@sapphire/snowflake";
import { client } from "../discord.js";
import pino from "../pino.js";
import { AVATAR_DOWNLOAD_SIZE, USER_ID_PLACEHOLDER } from "../utility/constants.js";
import {
	avatarURL,
	downloadAvatar,
	enqueue,
	formatUser,
	isClientError,
	timestamp,
	userTag,
} from "../utility/functions.js";
import { getMemberLogSettings } from "./guild-settings.js";

const LEAVE_COLOUR = 0x000000 as const;

/**
 * 4 weeks.
 */
const ESTABLISHED_ACCOUNT_AGE = 2_419_200_000 as const;

const queues = new Map<Snowflake, Promise<void>>();

function accountAgeColour(age: number) {
	const progress = Math.min(age / ESTABLISHED_ACCOUNT_AGE, 1);
	const tint = (intensity: number) => Math.trunc(255 * (0.3 + 0.7 * Math.min(intensity, 1)));
	return (tint(2 - 2 * progress) << 16) | (tint(2 * progress) << 8) | tint(0);
}

async function postMember({
	at,
	guildId,
	member,
	user,
}: {
	at: Date;
	guildId: Snowflake;
	member: APIGuildMember | null;
	user: APIUser;
}) {
	const settings = await getMemberLogSettings(guildId);

	if (!settings?.member_log_channel_id) {
		return;
	}

	const name = formatUser(
		userTag(user),
		user.id,
		settings.member_log_hyperlink?.replaceAll(USER_ID_PLACEHOLDER, user.id),
	);

	const createdAt = new Date(DiscordSnowflake.timestampFrom(user.id));

	const avatar =
		member?.avatar || user.avatar
			? await downloadAvatar(
					avatarURL(guildId, user, member, { size: AVATAR_DOWNLOAD_SIZE }),
					user.id,
				)
			: null;

	await client.api.channels.createMessage(settings.member_log_channel_id, {
		allowed_mentions: {},
		components: [
			{
				accent_color: member ? accountAgeColour(at.getTime() - createdAt.getTime()) : LEAVE_COLOUR,
				components: [
					{
						accessory: {
							media: {
								url: avatar ? `attachment://${avatar.name}` : avatarURL(guildId, user, member),
							},
							size: ThumbnailSize.Small,
							type: ComponentType.Thumbnail,
						},
						components: [
							{
								content: `### ${member ? "Joined" : "Left"}\n${name}`,
								type: ComponentType.TextDisplay,
							},
						],
						type: ComponentType.Section,
					},
					{ type: ComponentType.Separator },
					{
						content: `Created: ${timestamp(createdAt, "f")} (${timestamp(createdAt, "R")})`,
						type: ComponentType.TextDisplay,
					},
					{
						content: `-# ${timestamp(at, "f")} (${timestamp(at, "R")})`,
						type: ComponentType.TextDisplay,
					},
				],
				type: ComponentType.Container,
			},
		],
		files: avatar ? [avatar] : [],
		flags: MessageFlags.IsComponentsV2,
	});
}

export function logMember(
	data: GatewayGuildMemberAddDispatchData | GatewayGuildMemberRemoveDispatchData,
) {
	const guildId = data.guild_id;
	const member = "joined_at" in data ? data : null;
	const at = member?.joined_at ? new Date(member.joined_at) : new Date();

	enqueue(
		queues,
		guildId,
		async () => postMember({ at, guildId, member, user: data.user }),
		(error) => {
			if (isClientError(error)) {
				pino.warn({ error, guildId }, "Could not log a member.");
			} else {
				pino.error({ error, guildId }, "Failed to log a member.");
			}
		},
	);
}
