import type {
	APIApplicationCommandAutocompleteInteraction,
	APIChatInputApplicationCommandInteraction,
} from "@discordjs/core";
import attachmentSpam from "./chat-inputs/attachment-spam.js";
import caseLog from "./chat-inputs/case-log.js";
import caseCommand from "./chat-inputs/case.js";

export interface Command {
	readonly name: string;
	autocomplete?(interaction: APIApplicationCommandAutocompleteInteraction): Promise<void> | void;
	chatInput(interaction: APIChatInputApplicationCommandInteraction): Promise<void> | void;
}

export const CHAT_INPUT_COMMANDS = [
	attachmentSpam,
	caseCommand,
	caseLog,
] as const satisfies readonly Command[];

export const AUTOCOMPLETE_COMMANDS: readonly Required<Command>[] = CHAT_INPUT_COMMANDS.filter(
	(command) => "autocomplete" in command,
);
