import {
	type API,
	type APIInteraction,
	GatewayDispatchEvents,
	MessageFlags,
	RESTJSONErrorCodes,
} from "@discordjs/core";
import { DiscordAPIError } from "@discordjs/rest";
import { submitCases, submitMemberLog } from "../commands/chat-inputs/configuration.js";
import { AUTOCOMPLETE_COMMANDS, CHAT_INPUT_COMMANDS } from "../commands/index.js";
import pino from "../pino.js";
import { CASES_MODAL_CUSTOM_ID, MEMBER_LOG_MODAL_CUSTOM_ID } from "../utility/constants.js";
import { isAutocomplete, isChatInputCommand, isGuildModalSubmit } from "../utility/functions.js";
import type { Event } from "./index.js";

const name = GatewayDispatchEvents.InteractionCreate;

const ERROR_CONTENT = "Something went wrong. Please try again later." as const;

async function respondWithError(api: API, interaction: APIInteraction) {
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

async function handle(
	api: API,
	interaction: APIInteraction,
	description: string,
	handler: () => Promise<void>,
) {
	try {
		await handler();
	} catch (error) {
		pino.error(error, `Failed to handle the ${description}.`);

		// We cannot respond to this.
		if (
			error instanceof DiscordAPIError &&
			(error.code === RESTJSONErrorCodes.UnknownInteraction ||
				error.code === RESTJSONErrorCodes.CannotSendAnEmptyMessage)
		) {
			return;
		}

		try {
			await respondWithError(api, interaction);
		} catch (error) {
			pino.error(error, "Failed to respond from recovering an interaction error.");
		}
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

		if (isGuildModalSubmit(data)) {
			pino.info(data, `Modal submit: ${data.data.custom_id}`);

			switch (data.data.custom_id) {
				case CASES_MODAL_CUSTOM_ID: {
					await handle(api, data, "cases modal", async () => submitCases(data));
					return;
				}
				case MEMBER_LOG_MODAL_CUSTOM_ID: {
					await handle(api, data, "member log modal", async () => submitMemberLog(data));
					return;
				}
				default: {
					pino.warn(data, "Received an unknown modal.");
					return;
				}
			}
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

		await handle(api, data, `"${data.data.name}" command`, async () => command.chatInput(data));
	},
} satisfies Event<typeof name>;
