import {
	type APIChatInputApplicationCommandGuildInteraction,
	type APIChatInputApplicationCommandInteraction,
	type APILabelComponent,
	type APIModalSubmitGuildInteraction,
	ApplicationCommandOptionType,
	ChannelType,
	ComponentType,
	MessageFlags,
	PermissionFlagsBits,
	SelectMenuDefaultValueType,
	type Snowflake,
	TextInputStyle,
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
	updateMemberLog,
} from "../../features/guild-settings.js";
import {
	CASES_MODAL_CUSTOM_ID,
	CONFIGURATION_ATTACHMENT_SPAM_SUBCOMMAND_NAME,
	CONFIGURATION_CASES_SUBCOMMAND_NAME,
	CONFIGURATION_COMMAND_NAME,
	CONFIGURATION_ENABLED_OPTION_NAME,
	CONFIGURATION_MEMBER_LOG_SUBCOMMAND_NAME,
	CONFIGURATION_VIEW_SUBCOMMAND_NAME,
	MEMBER_LOG_MODAL_CUSTOM_ID,
	USER_ID_PLACEHOLDER,
} from "../../utility/constants.js";
import {
	getModalComponent,
	getOption,
	getSubcommand,
	inlineCode,
	isGuildChatInputCommand,
} from "../../utility/functions.js";
import { can } from "../../utility/permissions.js";
import type { Command } from "../index.js";

const ENABLED_CUSTOM_ID = "enabled" as const;

const HYPERLINK_CUSTOM_ID = "hyperlink" as const;

const CHANNEL_CUSTOM_ID = "channel" as const;

const EXAMPLE_HYPERLINK = `https://example.com/${USER_ID_PLACEHOLDER}` as const;

/**
 * Excludes what would break the link's markdown, and the braces of a mistyped placeholder.
 */
const HYPERLINK_REGEX = /^https?:\/\/[^\s()<>{}\\]+$/;

interface Log {
	readonly deletedChannelProblem: string;
	readonly permissions: readonly {
		readonly inChannel: boolean;
		readonly name: string;
		readonly permission: bigint;
	}[];
}

const LOG_CHANNEL_PERMISSIONS = [
	{ inChannel: true, name: "View Channel", permission: PermissionFlagsBits.ViewChannel },
	{ inChannel: true, name: "Send Messages", permission: PermissionFlagsBits.SendMessages },
	{ inChannel: true, name: "Attach Files", permission: PermissionFlagsBits.AttachFiles },
] as const satisfies Log["permissions"];

const CASE_LOG = {
	deletedChannelProblem: "The case log channel no longer exists. Choose a channel to log cases in.",
	permissions: [
		{ inChannel: false, name: "View Audit Log", permission: PermissionFlagsBits.ViewAuditLog },
		...LOG_CHANNEL_PERMISSIONS,
	],
} as const satisfies Log;

const MEMBER_LOG = {
	deletedChannelProblem:
		"The member log channel no longer exists. Choose a channel to log members in.",
	permissions: LOG_CHANNEL_PERMISSIONS,
} as const satisfies Log;

function missingPermissions(log: Log, guildId: Snowflake, channelId: Snowflake) {
	const guild = GUILD_CACHE.get(guildId);
	const currentUserId = getCurrentUserId();
	const member = currentUserId === null ? undefined : guild?.members.get(currentUserId);
	const channel = guild?.channels.get(channelId);

	if (!(guild && member && channel)) {
		return null;
	}

	const missing = log.permissions.filter(
		({ inChannel, permission }) =>
			!can(inChannel ? { channel, guild, member, permission } : { guild, member, permission }),
	);

	return missing.length === 0
		? null
		: `Missing permissions:\n${missing.map(({ name }) => `- \`${name}\``).join("\n")}`;
}

function logChannelProblem(log: Log, guildId: Snowflake, channelId: Snowflake) {
	if (GUILD_CACHE.get(guildId)?.channels.has(channelId) === false) {
		return log.deletedChannelProblem;
	}

	return missingPermissions(log, guildId, channelId);
}

async function describeConfiguration(guildId: Snowflake) {
	const {
		attachment_spam,
		case_log,
		case_log_channel_id,
		member_log,
		member_log_channel_id,
		member_log_hyperlink,
	} = await getGuildSettings(guildId);

	return [
		`Attachment spam protection: ${attachment_spam ? "Enabled" : "Disabled"}`,
		`Cases: ${case_log ? "Enabled" : "Disabled"}`,
		`Case log channel: ${case_log_channel_id === null ? "Not set" : `<#${case_log_channel_id}>`}`,
		case_log && case_log_channel_id !== null
			? logChannelProblem(CASE_LOG, guildId, case_log_channel_id)
			: null,
		`Member log: ${member_log ? "Enabled" : "Disabled"}`,
		`Member log channel: ${member_log_channel_id === null ? "Not set" : `<#${member_log_channel_id}>`}`,
		`Member log hyperlink: ${member_log_hyperlink === null ? "Not set" : inlineCode(member_log_hyperlink)}`,
		member_log && member_log_channel_id !== null
			? logChannelProblem(MEMBER_LOG, guildId, member_log_channel_id)
			: null,
	]
		.filter((line) => line !== null)
		.join("\n");
}

async function respond(
	interaction: APIChatInputApplicationCommandGuildInteraction | APIModalSubmitGuildInteraction,
	problem: string | null = null,
) {
	await client.api.interactions.reply(interaction.id, interaction.token, {
		content: problem ?? (await describeConfiguration(interaction.guild_id)),
		flags: MessageFlags.Ephemeral,
	});
}

function enabledLabel(enabled: boolean, description: string): APILabelComponent {
	return {
		component: { custom_id: ENABLED_CUSTOM_ID, default: enabled, type: ComponentType.Checkbox },
		description,
		label: "Enabled",
		type: ComponentType.Label,
	};
}

function channelLabel(
	guildId: Snowflake,
	channelId: Snowflake | null,
	description: string,
): APILabelComponent {
	const isSelectable =
		channelId !== null && GUILD_CACHE.get(guildId)?.channels.has(channelId) !== false;

	return {
		component: {
			channel_types: [ChannelType.GuildText],
			custom_id: CHANNEL_CUSTOM_ID,
			default_values: isSelectable
				? [{ id: channelId, type: SelectMenuDefaultValueType.Channel }]
				: [],
			max_values: 1,
			min_values: 0,
			required: false,
			type: ComponentType.ChannelSelect,
		},
		description,
		label: "Channel",
		type: ComponentType.Label,
	};
}

function getLogModalValues({ data: { components } }: APIModalSubmitGuildInteraction) {
	const { value: enabled } = getModalComponent(
		components,
		ENABLED_CUSTOM_ID,
		ComponentType.Checkbox,
	);

	const {
		values: [channelId = null],
	} = getModalComponent(components, CHANNEL_CUSTOM_ID, ComponentType.ChannelSelect);

	return { channelId, enabled };
}

async function openCasesModal(interaction: APIChatInputApplicationCommandGuildInteraction) {
	const { case_log, case_log_channel_id } = await getGuildSettings(interaction.guild_id);

	await client.api.interactions.createModal(interaction.id, interaction.token, {
		components: [
			enabledLabel(case_log, "Record moderation cases."),
			channelLabel(
				interaction.guild_id,
				case_log_channel_id,
				"The channel to log cases in. Needed to enable cases.",
			),
		],
		custom_id: CASES_MODAL_CUSTOM_ID,
		title: "Cases",
	});
}

export async function submitCases(interaction: APIModalSubmitGuildInteraction) {
	const guildId = interaction.guild_id;
	const { channelId, enabled } = getLogModalValues(interaction);
	let problem: string | null = null;

	if (!enabled) {
		await disableCases(guildId, channelId);
	} else if (channelId === null) {
		problem = "Choose a channel to log cases in.";
	} else {
		problem = missingPermissions(CASE_LOG, guildId, channelId);

		if (!problem) {
			await enableCases(guildId, channelId);
			schedulePosting(guildId);
		}
	}

	await respond(interaction, problem);
}

async function openMemberLogModal(interaction: APIChatInputApplicationCommandGuildInteraction) {
	const { member_log, member_log_channel_id, member_log_hyperlink } = await getGuildSettings(
		interaction.guild_id,
	);

	await client.api.interactions.createModal(interaction.id, interaction.token, {
		components: [
			enabledLabel(member_log, "Log members joining and leaving."),
			{
				component: {
					custom_id: HYPERLINK_CUSTOM_ID,
					max_length: 512,
					placeholder: EXAMPLE_HYPERLINK,
					required: false,
					style: TextInputStyle.Short,
					type: ComponentType.TextInput,
					...(member_log_hyperlink === null ? {} : { value: member_log_hyperlink }),
				},
				description: `Where usernames link to. ${USER_ID_PLACEHOLDER} becomes the user's id.`,
				label: "Hyperlink",
				type: ComponentType.Label,
			},
			channelLabel(
				interaction.guild_id,
				member_log_channel_id,
				"The channel to log members in. Needed to enable the member log.",
			),
		],
		custom_id: MEMBER_LOG_MODAL_CUSTOM_ID,
		title: "Member log",
	});
}

export async function submitMemberLog(interaction: APIModalSubmitGuildInteraction) {
	const guildId = interaction.guild_id;
	const { channelId, enabled } = getLogModalValues(interaction);

	const hyperlink = getModalComponent(
		interaction.data.components,
		HYPERLINK_CUSTOM_ID,
		ComponentType.TextInput,
	).value.trim();

	const url = hyperlink.replaceAll(USER_ID_PLACEHOLDER, interaction.member.user.id);
	let problem: string | null = null;

	if (hyperlink && !(HYPERLINK_REGEX.test(url) && URL.canParse(url))) {
		problem = `${inlineCode(hyperlink)} is not a valid URL. Enter one like ${inlineCode(EXAMPLE_HYPERLINK)}.`;
	} else if (enabled) {
		problem =
			channelId === null
				? "Choose a channel to log members in."
				: missingPermissions(MEMBER_LOG, guildId, channelId);
	}

	if (!problem) {
		await updateMemberLog(guildId, { channelId, enabled, hyperlink: hyperlink || null });
	}

	await respond(interaction, problem);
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

		const subcommand = getSubcommand(interaction.data.options);

		switch (subcommand?.name) {
			case CONFIGURATION_VIEW_SUBCOMMAND_NAME: {
				await respond(interaction);
				return;
			}
			case CONFIGURATION_ATTACHMENT_SPAM_SUBCOMMAND_NAME: {
				const enabled = getOption(
					subcommand.options,
					CONFIGURATION_ENABLED_OPTION_NAME,
					ApplicationCommandOptionType.Boolean,
				)?.value;

				if (enabled !== undefined) {
					await setAttachmentSpamEnabled(interaction.guild_id, enabled);
				}

				await respond(interaction);
				return;
			}
			case CONFIGURATION_CASES_SUBCOMMAND_NAME: {
				await openCasesModal(interaction);
				return;
			}
			case CONFIGURATION_MEMBER_LOG_SUBCOMMAND_NAME: {
				await openMemberLogModal(interaction);
				return;
			}
			default: {
				await respond(interaction, "Something went wrong. Please try again later.");
			}
		}
	},
} as const satisfies Command;
