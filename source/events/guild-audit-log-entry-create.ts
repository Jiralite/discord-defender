import { GatewayDispatchEvents } from "@discordjs/core";
import { handleAuditLogEntry } from "../features/audit-log.js";
import type { Event } from "./index.js";

const name = GatewayDispatchEvents.GuildAuditLogEntryCreate;

export default {
	name,
	fire({ data }) {
		handleAuditLogEntry(data);
	},
} satisfies Event<typeof name>;
