import process from "node:process";
import { info, setFailed, summary } from "@actions/core";
import {
	API,
	ApplicationCommandOptionType,
	ApplicationCommandType,
	ApplicationIntegrationType,
	ChannelType,
	InteractionContextType,
	PermissionFlagsBits,
	type RESTPutAPIApplicationCommandsJSONBody,
} from "@discordjs/core";
import { REST } from "@discordjs/rest";
import { z } from "zod/v4";
import {
	CASE_COMMAND_NAME,
	CASE_EDIT_SUBCOMMAND_NAME,
	CASE_OPTION_NAME,
	CASE_POST_OPTION_NAME,
	CASE_REASON_OPTION_NAME,
	CASE_VIEW_SUBCOMMAND_NAME,
	CONFIGURATION_ATTACHMENT_SPAM_SUBCOMMAND_NAME,
	CONFIGURATION_CASES_SUBCOMMAND_NAME,
	CONFIGURATION_COMMAND_NAME,
	CONFIGURATION_ENABLED_OPTION_NAME,
	CONFIGURATION_MEMBER_LOG_SUBCOMMAND_NAME,
	CONFIGURATION_VIEW_SUBCOMMAND_NAME,
	MAXIMUM_REASON_LENGTH,
} from "./constants.js";

const envSchema = z.object({
	GITHUB_ACTIONS: z
		.string()
		.optional()
		.transform((value) => value === "true"),
	DISCORD_TOKEN: z.string().trim().min(1),
});

const { GITHUB_ACTIONS, DISCORD_TOKEN } = envSchema.parse(process.env);

const COMMANDS: RESTPutAPIApplicationCommandsJSONBody = [
	{
		name: CASE_COMMAND_NAME,
		description: "View or edit a case.",
		type: ApplicationCommandType.ChatInput,
		options: [
			{
				type: ApplicationCommandOptionType.Subcommand,
				name: CASE_VIEW_SUBCOMMAND_NAME,
				description: "View a case.",
				options: [
					{
						type: ApplicationCommandOptionType.String,
						name: CASE_OPTION_NAME,
						description: "The case to view. Search by number, user, or reason.",
						required: true,
						autocomplete: true,
					},
				],
			},
			{
				type: ApplicationCommandOptionType.Subcommand,
				name: CASE_EDIT_SUBCOMMAND_NAME,
				description: "Edit a case's reason, or link a forum post to it.",
				options: [
					{
						type: ApplicationCommandOptionType.String,
						name: CASE_OPTION_NAME,
						description: "The case to edit. Search by number, user, or reason.",
						required: true,
						autocomplete: true,
					},
					{
						type: ApplicationCommandOptionType.String,
						name: CASE_REASON_OPTION_NAME,
						description: "The new reason.",
						max_length: MAXIMUM_REASON_LENGTH,
					},
					{
						type: ApplicationCommandOptionType.Channel,
						name: CASE_POST_OPTION_NAME,
						description: "A forum post about the case.",
						channel_types: [ChannelType.PublicThread],
					},
				],
			},
		],
		default_member_permissions: String(PermissionFlagsBits.ViewAuditLog),
		integration_types: [ApplicationIntegrationType.GuildInstall],
		contexts: [InteractionContextType.Guild],
	},
	{
		name: CONFIGURATION_COMMAND_NAME,
		description: "View or change what is enabled in this server.",
		type: ApplicationCommandType.ChatInput,
		options: [
			{
				type: ApplicationCommandOptionType.Subcommand,
				name: CONFIGURATION_VIEW_SUBCOMMAND_NAME,
				description: "View what is enabled in this server.",
			},
			{
				type: ApplicationCommandOptionType.Subcommand,
				name: CONFIGURATION_ATTACHMENT_SPAM_SUBCOMMAND_NAME,
				description: "Enable or disable attachment spam protection.",
				options: [
					{
						type: ApplicationCommandOptionType.Boolean,
						name: CONFIGURATION_ENABLED_OPTION_NAME,
						description: "Whether attachment spam protection should be enabled.",
						required: true,
					},
				],
			},
			{
				type: ApplicationCommandOptionType.Subcommand,
				name: CONFIGURATION_CASES_SUBCOMMAND_NAME,
				description: "Set up recording moderation cases.",
			},
			{
				type: ApplicationCommandOptionType.Subcommand,
				name: CONFIGURATION_MEMBER_LOG_SUBCOMMAND_NAME,
				description: "Set up logging members joining and leaving.",
			},
		],
		default_member_permissions: String(PermissionFlagsBits.ManageGuild),
		integration_types: [ApplicationIntegrationType.GuildInstall],
		contexts: [InteractionContextType.Guild],
	},
] as const;

const errors: unknown[] = [];
const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
const api = new API(rest);
info("Setting application commands...");

try {
	const applicationId = (await api.users.getCurrent()).id;
	await api.applicationCommands.bulkOverwriteGlobalCommands(applicationId, COMMANDS);
} catch (error) {
	errors.push(error);
}

const deploymentResults: string[][] = [];

if (errors.length > 0) {
	deploymentResults.push(["Discord", "Failed", `${errors.length} error(s).`]);
} else {
	deploymentResults.push(["Discord", "Success", `${COMMANDS.length} command(s).`]);
}

const result = summary.addHeading("Commands deployment").addTable([
	[
		{ data: "Platform", header: true },
		{ data: "Status", header: true },
		{ data: "Details", header: true },
	],
	...deploymentResults,
]);

if (errors.length > 0) {
	result.addDetails("Errors", `\`\`\`\n${errors.join("\n\n")}\n\`\`\``);
}

if (GITHUB_ACTIONS) {
	await result.write();
} else {
	info(result.stringify());
}

if (errors.length > 0) {
	setFailed("Command deployment failed.");
	process.exit(1);
}
