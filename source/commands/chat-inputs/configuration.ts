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
import {
	disableCases,
	enableCases,
	getGuildSettings,
	setAttachmentSpamEnabled,
	setCaseLogChannelId,
} from "../../features/guild-settings.js";
import {
	CONFIGURATION_ATTACHMENT_SPAM_OPTION_NAME,
	CONFIGURATION_CASE_LOG_CHANNEL_OPTION_NAME,
	CONFIGURATION_CASES_OPTION_NAME,
	CONFIGURATION_COMMAND_NAME,
} from "../../utility/constants.js";
import { getOption, isGuildChatInputCommand } from "../../utility/functions.js";
import { can } from "../../utility/permissions.js";
import type { Command } from "../index.js";

const CASE_PERMISSIONS = [
	{ inChannel: false, name: "View Audit Log", permission: PermissionFlagsBits.ViewAuditLog },
	{ inChannel: true, name: "View Channel", permission: PermissionFlagsBits.ViewChannel },
	{ inChannel: true, name: "Send Messages", permission: PermissionFlagsBits.SendMessages },
	{ inChannel: true, name: "Attach Files", permission: PermissionFlagsBits.AttachFiles },
] as const satisfies readonly { inChannel: boolean; name: string; permission: bigint }[];

function missingPermissions(guildId: Snowflake, channelId: Snowflake) {
	const guild = GUILD_CACHE.get(guildId);
	const currentUserId = getCurrentUserId();
	const member = currentUserId === null ? undefined : guild?.members.get(currentUserId);
	const channel = guild?.channels.get(channelId);

	if (!(guild && member && channel)) {
		return null;
	}

	const missing = CASE_PERMISSIONS.filter(
		({ inChannel, permission }) =>
			!can(inChannel ? { channel, guild, member, permission } : { guild, member, permission }),
	);

	return missing.length === 0
		? null
		: `Missing permissions:\n${missing.map(({ name }) => `- \`${name}\``).join("\n")}`;
}

function caseLogChannelProblem(guildId: Snowflake, channelId: Snowflake) {
	if (GUILD_CACHE.get(guildId)?.channels.has(channelId) === false) {
		return "The case log channel no longer exists. Choose a channel to log cases in.";
	}

	return missingPermissions(guildId, channelId);
}

async function updateCases(
	guildId: Snowflake,
	cases: boolean | undefined,
	caseLogChannelId: Snowflake | undefined,
) {
	if (cases === undefined && caseLogChannelId === undefined) {
		return null;
	}

	const guildSettings = await getGuildSettings(guildId);

	if (!(cases ?? guildSettings.case_log)) {
		if (cases === false) {
			await disableCases(guildId);
		}

		if (caseLogChannelId !== undefined) {
			await setCaseLogChannelId(guildId, caseLogChannelId);
		}

		return null;
	}

	const channelId = caseLogChannelId ?? guildSettings.case_log_channel_id;

	if (channelId === null) {
		return "Choose a channel to log cases in.";
	}

	const problem =
		caseLogChannelId === undefined
			? caseLogChannelProblem(guildId, channelId)
			: missingPermissions(guildId, channelId);

	if (problem) {
		return problem;
	}

	await enableCases(guildId, channelId);
	schedulePosting(guildId);
	return null;
}

async function describeConfiguration(guildId: Snowflake) {
	const { attachment_spam, case_log, case_log_channel_id } = await getGuildSettings(guildId);

	const lines = [
		`Attachment spam protection: ${attachment_spam ? "Enabled" : "Disabled"}`,
		`Cases: ${case_log ? "Enabled" : "Disabled"}`,
		`Case log channel: ${case_log_channel_id === null ? "Not set" : `<#${case_log_channel_id}>`}`,
	];

	const problem =
		case_log && case_log_channel_id !== null
			? caseLogChannelProblem(guildId, case_log_channel_id)
			: null;

	if (problem) {
		lines.push(problem);
	}

	return lines.join("\n");
}

export default {
	name: CONFIGURATION_COMMAND_NAME,
	async chatInput(interaction: APIChatInputApplicationCommandInteraction) {
		if (!isGuildChatInputCommand(interaction)) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: "This command can only be used in a server.",
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		const guildId = interaction.guild_id;
		const { options } = interaction.data;

		const problem = await updateCases(
			guildId,
			getOption(options, CONFIGURATION_CASES_OPTION_NAME, ApplicationCommandOptionType.Boolean)
				?.value,
			getOption(
				options,
				CONFIGURATION_CASE_LOG_CHANNEL_OPTION_NAME,
				ApplicationCommandOptionType.Channel,
			)?.value,
		);

		if (problem) {
			await client.api.interactions.reply(interaction.id, interaction.token, {
				content: problem,
				flags: MessageFlags.Ephemeral,
			});

			return;
		}

		const attachmentSpam = getOption(
			options,
			CONFIGURATION_ATTACHMENT_SPAM_OPTION_NAME,
			ApplicationCommandOptionType.Boolean,
		)?.value;

		if (attachmentSpam !== undefined) {
			await setAttachmentSpamEnabled(guildId, attachmentSpam);
		}

		await client.api.interactions.reply(interaction.id, interaction.token, {
			content: await describeConfiguration(guildId),
			flags: MessageFlags.Ephemeral,
		});
	},
} as const satisfies Command;
