import { GatewayDispatchEvents } from "@discordjs/core";
import { GUILD_CACHE } from "../caches/guilds.js";
import { logMember } from "../features/member-log.js";
import { GuildMember } from "../models/discord/guild-member.js";
import pino from "../pino.js";
import type { Event } from "./index.js";

const name = GatewayDispatchEvents.GuildMemberAdd;

export default {
	name,
	fire({ data }) {
		const guild = GUILD_CACHE.get(data.guild_id);

		if (!guild) {
			pino.warn({ data }, `Received a ${name} packet for an uncached guild.`);
			return;
		}

		// Discord also sends this for people who are already members.
		if (!guild.members.has(data.user.id)) {
			logMember(data);
		}

		guild.members.set(data.user.id, new GuildMember(data));
	},
} satisfies Event<typeof name>;
