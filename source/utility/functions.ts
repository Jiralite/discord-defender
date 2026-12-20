import {
	type APIApplicationCommandAutocompleteInteraction,
	type APIApplicationCommandInteractionDataOption,
	type APIChatInputApplicationCommandGuildInteraction,
	type APIChatInputApplicationCommandInteraction,
	type APIInteraction,
	ApplicationCommandOptionType,
	ApplicationCommandType,
	InteractionType,
} from "@discordjs/core";

export function isChatInputCommand(
	interaction: APIInteraction,
): interaction is APIChatInputApplicationCommandInteraction {
	return (
		interaction.type === InteractionType.ApplicationCommand &&
		interaction.data.type === ApplicationCommandType.ChatInput
	);
}

export function isGuildChatInputCommand(
	interaction: APIInteraction,
): interaction is APIChatInputApplicationCommandGuildInteraction {
	return isChatInputCommand(interaction) && "guild_id" in interaction;
}

export function isAutocomplete(
	interaction: APIInteraction,
): interaction is APIApplicationCommandAutocompleteInteraction {
	return interaction.type === InteractionType.ApplicationCommandAutocomplete;
}

export function getSubcommand<Type extends InteractionType>(
	options: readonly APIApplicationCommandInteractionDataOption<Type>[] | undefined,
) {
	const [option] = options ?? [];
	return option?.type === ApplicationCommandOptionType.Subcommand ? option : undefined;
}

export function getOption<
	Type extends InteractionType,
	OptionType extends ApplicationCommandOptionType,
>(
	options: readonly APIApplicationCommandInteractionDataOption<Type>[] | undefined,
	name: string,
	type: OptionType,
) {
	return options?.find(
		(
			option,
		): option is Extract<APIApplicationCommandInteractionDataOption<Type>, { type: OptionType }> =>
			option.name === name && option.type === type,
	);
}
