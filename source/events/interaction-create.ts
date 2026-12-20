import {
	type API,
	type APIChatInputApplicationCommandInteraction,
	GatewayDispatchEvents,
	MessageFlags,
	RESTJSONErrorCodes,
} from "@discordjs/core";
import { DiscordAPIError } from "@discordjs/rest";
import { AUTOCOMPLETE_COMMANDS, CHAT_INPUT_COMMANDS } from "../commands/index.js";
import pino from "../pino.js";
import { isAutocomplete, isChatInputCommand } from "../utility/functions.js";
import type { Event } from "./index.js";

const name = GatewayDispatchEvents.InteractionCreate;

const ERROR_CONTENT = "Something went wrong. Please try again later." as const;

async function respondWithError(api: API, interaction: APIChatInputApplicationCommandInteraction) {
	try {
		await api.interactions.reply(interaction.id, interaction.token, {
			content: ERROR_CONTENT,
			flags: MessageFlags.Ephemeral,
		});
	} catch (error) {
		if (!(
			error instanceof DiscordAPIError &&
			error.code === RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged
		)) {
			throw error;
		}

		await api.interactions.editReply(interaction.application_id, interaction.token, {
			content: ERROR_CONTENT,
		});
	}
}

export default {
	name,
	async fire({ api, data }) {
		if (isAutocomplete(data)) {
			const command = AUTOCOMPLETE_COMMANDS.find(({ name }) => name === data.data.name);

			if (!command) {
				pino.warn(data, "Received an unknown autocomplete interaction.");
				return;
			}

			try {
				await command.autocomplete(data);
			} catch (error) {
				pino.error(error, `Failed to handle autocomplete for the "${data.data.name}" command.`);
			}

			return;
		}

		if (!isChatInputCommand(data)) {
			return;
		}

		pino.info(data, `Chat input command: ${data.data.name}`);

		const command = CHAT_INPUT_COMMANDS.find(
			(chatInputCommand) => chatInputCommand.name === data.data.name,
		);

		if (!command) {
			pino.warn(data, "Received an unknown chat input command.");
			return;
		}

		try {
			await command.chatInput(data);
		} catch (error) {
			pino.error(error, `Failed to handle the "${data.data.name}" command.`);

			// We cannot respond to this.
			if (
				error instanceof DiscordAPIError &&
				(error.code === RESTJSONErrorCodes.UnknownInteraction ||
					error.code === RESTJSONErrorCodes.CannotSendAnEmptyMessage)
			) {
				return;
			}

			try {
				await respondWithError(api, data);
			} catch (error) {
				pino.error(error, "Failed to respond from recovering an interaction error.");
			}
		}
	},
} satisfies Event<typeof name>;
