import {
	type APIApplicationCommandAutocompleteInteraction,
	type APIApplicationCommandInteractionDataOption,
	type APIChatInputApplicationCommandGuildInteraction,
	type APIChatInputApplicationCommandInteraction,
	type APIGuildMember,
	type APIInteraction,
	type APIModalSubmissionComponent,
	type APIModalSubmitGuildInteraction,
	type APIUser,
	ApplicationCommandOptionType,
	ApplicationCommandType,
	ComponentType,
	InteractionType,
	type ModalSubmitComponent,
	type Snowflake,
} from "@discordjs/core";
import {
	calculateUserDefaultAvatarIndex,
	DiscordAPIError,
	type ImageURLOptions,
} from "@discordjs/rest";
import { client } from "../discord.js";
import pino from "../pino.js";

const AVATAR_DOWNLOAD_TIMEOUT = 5_000 as const;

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

export function isGuildModalSubmit(
	interaction: APIInteraction,
): interaction is APIModalSubmitGuildInteraction {
	return interaction.type === InteractionType.ModalSubmit && "guild_id" in interaction;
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

export function getModalComponent<Type extends ModalSubmitComponent["type"]>(
	components: readonly APIModalSubmissionComponent[],
	customId: string,
	type: Type,
) {
	const component = components
		.flatMap((label) => (label.type === ComponentType.Label ? [label.component] : []))
		.find(
			(component): component is Extract<ModalSubmitComponent, { type: Type }> =>
				component.custom_id === customId && component.type === type,
		);

	if (!component) {
		throw new Error(`The modal has no "${customId}" component.`);
	}

	return component;
}

export function userTag(user: Pick<APIUser, "discriminator" | "username">) {
	return user.discriminator === "0" ? user.username : `${user.username}#${user.discriminator}`;
}

export function inlineCode(text: string) {
	return text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``;
}

export function formatUser(username: string | null, userId: Snowflake, url?: string) {
	if (username === null) {
		return `<@${userId}>`;
	}

	const name = inlineCode(username);
	return `${url ? `[${name}](${url})` : name} <@${userId}>`;
}

export function timestamp(date: Date, style: "f" | "R") {
	return `<t:${Math.floor(date.getTime() / 1_000)}:${style}>`;
}

export function avatarURL(
	guildId: Snowflake,
	user: APIUser,
	member: APIGuildMember | null,
	options?: Readonly<ImageURLOptions>,
) {
	if (member?.avatar) {
		return client.rest.cdn.guildMemberAvatar(guildId, user.id, member.avatar, options);
	}

	return user.avatar
		? client.rest.cdn.avatar(user.id, user.avatar, options)
		: client.rest.cdn.defaultAvatar(
				user.discriminator === "0"
					? calculateUserDefaultAvatarIndex(user.id)
					: Number(user.discriminator) % 5,
			);
}

export async function downloadAvatar(url: string, userId: Snowflake) {
	try {
		const response = await fetch(url, { signal: AbortSignal.timeout(AVATAR_DOWNLOAD_TIMEOUT) });

		if (!response.ok) {
			throw new Error(`HTTP ${response.status}`);
		}

		return { data: await response.bytes(), name: `${userId}-avatar.webp` };
	} catch (error) {
		pino.warn({ error, url }, "Could not download an avatar.");
		return null;
	}
}

export function isClientError(error: unknown): error is DiscordAPIError {
	return error instanceof DiscordAPIError && error.status >= 400 && error.status < 500;
}

export function enqueue(
	queues: Map<Snowflake, Promise<void>>,
	guildId: Snowflake,
	task: () => Promise<void>,
	handleError: (error: unknown) => void,
) {
	const queued = (queues.get(guildId) ?? Promise.resolve()).then(task).catch(handleError);
	queues.set(guildId, queued);

	void queued.then(() => {
		if (queues.get(guildId) === queued) {
			queues.delete(guildId);
		}
	});
}
