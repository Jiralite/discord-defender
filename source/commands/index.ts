import type {
	APIApplicationCommandAutocompleteInteraction,
	APIChatInputApplicationCommandInteraction,
} from "@discordjs/core";
import caseCommand from "./chat-inputs/case.js";
import configuration from "./chat-inputs/configuration.js";

export interface Command {
	readonly name: string;
	autocomplete?(interaction: APIApplicationCommandAutocompleteInteraction): Promise<void> | void;
	chatInput(interaction: APIChatInputApplicationCommandInteraction): Promise<void> | void;
}

export const CHAT_INPUT_COMMANDS = [
	caseCommand,
	configuration,
] as const satisfies readonly Command[];

export const AUTOCOMPLETE_COMMANDS: readonly Required<Command>[] = CHAT_INPUT_COMMANDS.filter(
	(command) => "autocomplete" in command,
);
