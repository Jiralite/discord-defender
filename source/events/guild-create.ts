import { GatewayDispatchEvents } from "@discordjs/core";
import { GUILD_CACHE } from "../caches/guilds.js";
import { catchUpAuditLog } from "../features/audit-log.js";
import { schedulePosting } from "../features/cases.js";
import { Guild } from "../models/discord/guild.js";
import pino from "../pino.js";
import type { Event } from "./index.js";

const name = GatewayDispatchEvents.GuildCreate;

export default {
	name,
	fire({ data }) {
		const cachedGuild = GUILD_CACHE.get(data.id);

		if (cachedGuild) {
			if (cachedGuild.unavailable && !data.unavailable) {
				pino.info({ guildId: data.id }, "Guild is available.");
				cachedGuild.unavailable = false;
			}
		} else {
			const guild = new Guild(data);
			GUILD_CACHE.set(guild.id, guild);
		}

		if (!data.unavailable) {
			catchUpAuditLog(data.id);
			schedulePosting(data.id);
		}
	},
} satisfies Event<typeof name>;
