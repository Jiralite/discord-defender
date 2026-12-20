import {
	type APIChatInputApplicationCommandInteraction,
	ApplicationCommandOptionType,
	MessageFlags,
	PermissionFlagsBits,
	type Snowflake,
} from "@discordjs/core";
import { GUILD_CACHE } from "../../caches/guilds.js";
import { getCurrentUserId } from "../../caches/users.js";
import { client } from "../../discord.js";
import { schedulePosting } from "../../features/cases.js";
import { disableCases, enableCases, getCaseLogChannelId } from "../../features/guild-settings.js";
import {
	CASE_LOG_CHANNEL_OPTION_NAME,
	CASE_LOG_COMMAND_NAME,
	CASE_LOG_ENABLED_OPTION_NAME,
} from "../../utility/constants.js";
import { getOption, isGuildChatInputCommand } from "../../utility/functions.js";
import { can } from "../../utility/permissions.js";
import type { Command } from "../index.js";

function missingPermissions(guildId: Snowflake, channelId: Snowflake) {
	const guild = GUILD_CACHE.get(guildId);
	const currentUserId = getCurrentUserId();
	const member = currentUserId === null ? undefined : guild?.members.get(currentUserId);
	const channel = guild?.channels.get(channelId);

	if (!(guild && member && channel)) {
		return null;
	}

	if (!can({ guild, member, permission: PermissionFlagsBits.ViewAuditLog })) {
		return "I need the View Audit Log permission to record cases.";
	}

	if (
		!can({
			channel,
			guild,
			member,
			permission:
				PermissionFlagsBits.ViewChannel |
				PermissionFlagsBits.SendMessages |
				PermissionFlagsBits.EmbedLinks,
		})
	) {
		return `I need the View Channel, Send Messages, and Embed Links permissions in <#${channelId}>.`;
	}

	return null;
}

export default {
	name: CASE_LOG_COMMAND_NAME,
	async chatInput(interaction: APIChatInputApplicationCommandInteraction) {
		if (!isGuildChatInputCommand(interaction)) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: "This command can only be used in a server.",
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		const guildId = interaction.guild_id;

		const enabled = getOption(
			interaction.data.options,
			CASE_LOG_ENABLED_OPTION_NAME,
			ApplicationCommandOptionType.Boolean,
		)?.value;

		if (enabled === undefined) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: "Something went wrong. Please try again later.",
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		if (!enabled) {
			await disableCases(guildId);

			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: "Cases are no longer recorded.",
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		const channelOption = getOption(
			interaction.data.options,
			CASE_LOG_CHANNEL_OPTION_NAME,
			ApplicationCommandOptionType.Channel,
		)?.value;

		const channelId = channelOption ?? (await getCaseLogChannelId(guildId));

		if (channelId === null) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: "Choose a channel to log cases in.",
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		if (
			channelOption === undefined &&
			GUILD_CACHE.get(guildId)?.channels.has(channelId) === false
		) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: "The case log channel no longer exists. Choose a channel to log cases in.",
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		const problem = missingPermissions(guildId, channelId);

		if (problem) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: problem,
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		await enableCases(guildId, channelId);
		schedulePosting(guildId);

		await client.api.interactions.reply(interaction.id, interaction.token, {
			content: `Cases will be logged in <#${channelId}>.`,
			flags: MessageFlags.Ephemeral,
		});
	},
} as const satisfies Command;
