import {
	type APIApplicationCommandAutocompleteInteraction,
	type APIApplicationCommandInteractionDataOption,
	type APIChatInputApplicationCommandGuildInteraction,
	type APIChatInputApplicationCommandInteraction,
	ApplicationCommandOptionType,
	ChannelType,
	ComponentType,
	type InteractionType,
	MessageFlags,
	type Snowflake,
} from "@discordjs/core";
import { GUILD_CACHE } from "../../caches/guilds.js";
import { client } from "../../discord.js";
import {
	caseLogMessageURL,
	getCase,
	refreshCaseLogMessage,
	renderCase,
	searchCases,
	updateCase,
} from "../../features/cases.js";
import { caseChoiceName, parseCaseNumber } from "../../utility/cases.js";
import {
	CASE_COMMAND_NAME,
	CASE_EDIT_SUBCOMMAND_NAME,
	CASE_OPTION_NAME,
	CASE_POST_OPTION_NAME,
	CASE_REASON_OPTION_NAME,
	CASE_VIEW_SUBCOMMAND_NAME,
} from "../../utility/constants.js";
import { getOption, getSubcommand, isGuildChatInputCommand } from "../../utility/functions.js";
import type { Command } from "../index.js";

type ChatInputOptions =
	| readonly APIApplicationCommandInteractionDataOption<InteractionType.ApplicationCommand>[]
	| undefined;

function isForumPost(
	interaction: APIChatInputApplicationCommandGuildInteraction,
	postId: Snowflake,
) {
	const post = interaction.data.resolved?.channels?.[postId];

	if (post?.type !== ChannelType.PublicThread || !post.parent_id) {
		return false;
	}

	const parent = GUILD_CACHE.get(interaction.guild_id)?.channels.get(post.parent_id);
	return parent?.type === ChannelType.GuildForum || parent?.type === ChannelType.GuildMedia;
}

function getCaseNumber(options: ChatInputOptions) {
	const value = getOption(options, CASE_OPTION_NAME, ApplicationCommandOptionType.String)?.value;
	return value === undefined ? null : parseCaseNumber(value);
}

async function view(
	interaction: APIChatInputApplicationCommandGuildInteraction,
	options: ChatInputOptions,
) {
	await client.api.interactions.defer(interaction.id, interaction.token, {
		flags: MessageFlags.Ephemeral,
	});

	const caseNumber = getCaseNumber(options);
	const row = caseNumber === null ? undefined : await getCase(interaction.guild_id, caseNumber);

	if (!row) {
		await client.api.interactions.editReply(interaction.application_id, interaction.token, {
			content: "That case does not exist.",
		});

		return;
	}

	const logMessageURL = caseLogMessageURL(row);
	const container = await renderCase(row);

	await client.api.interactions.editReply(interaction.application_id, interaction.token, {
		allowed_mentions: {},
		components:
			logMessageURL === null
				? [container]
				: [{ content: logMessageURL, type: ComponentType.TextDisplay }, container],
		flags: MessageFlags.IsComponentsV2,
	});
}

async function edit(
	interaction: APIChatInputApplicationCommandGuildInteraction,
	options: ChatInputOptions,
) {
	const caseNumber = getCaseNumber(options);
	const reason = getOption(
		options,
		CASE_REASON_OPTION_NAME,
		ApplicationCommandOptionType.String,
	)?.value;
	const postId = getOption(
		options,
		CASE_POST_OPTION_NAME,
		ApplicationCommandOptionType.Channel,
	)?.value;

	if (reason === undefined && postId === undefined) {
		await client.api.interactions.reply(interaction.id, interaction.token, {
			content: "Give a new reason, a post to link, or both.",
			flags: MessageFlags.Ephemeral,
		});

		return;
	}

	if (postId !== undefined && !isForumPost(interaction, postId)) {
		await client.api.interactions.reply(interaction.id, interaction.token, {
			content: `<#${postId}> is not a forum post.`,
			flags: MessageFlags.Ephemeral,
		});

		return;
	}

	await client.api.interactions.defer(interaction.id, interaction.token, {
		flags: MessageFlags.Ephemeral,
	});

	const row =
		caseNumber === null
			? undefined
			: await updateCase(interaction.guild_id, caseNumber, { postId, reason });
	let content: string;

	if (row) {
		const logMessageURL = caseLogMessageURL(row);

		if (logMessageURL === null) {
			content = `Case #${caseNumber} updated.`;
		} else if (await refreshCaseLogMessage(row)) {
			content = `Case #${caseNumber} updated: ${logMessageURL}`;
		} else {
			content = `Case #${caseNumber} updated, but its log message could not be edited.`;
		}
	} else {
		content = "That case does not exist.";
	}

	await client.api.interactions.editReply(interaction.application_id, interaction.token, {
		content,
	});
}

export default {
	name: CASE_COMMAND_NAME,
	async autocomplete(interaction: APIApplicationCommandAutocompleteInteraction) {
		const query = getOption(
			getSubcommand(interaction.data.options)?.options,
			CASE_OPTION_NAME,
			ApplicationCommandOptionType.String,
		)?.value;

		const cases =
			interaction.guild_id === undefined || query === undefined
				? []
				: await searchCases(interaction.guild_id, query);

		await client.api.interactions.createAutocompleteResponse(interaction.id, interaction.token, {
			choices: cases.map((row) => ({
				name: caseChoiceName({
					caseNumber: row.case_number,
					reason: row.reason,
					type: row.type,
					userId: row.user_id,
					username: row.username,
				}),
				value: String(row.case_number),
			})),
		});
	},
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
			case CASE_VIEW_SUBCOMMAND_NAME: {
				await view(interaction, subcommand.options);
				return;
			}
			case CASE_EDIT_SUBCOMMAND_NAME: {
				await edit(interaction, subcommand.options);
				return;
			}
			default: {
				await client.api.interactions.reply(interaction.id, interaction.token, {
					content: "Something went wrong. Please try again later.",
					flags: MessageFlags.Ephemeral,
				});
			}
		}
	},
} as const satisfies Command;
