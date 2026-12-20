import {
	type APIAuditLogEntry,
	type APIUser,
	type GatewayGuildAuditLogEntryCreateDispatchData,
	RESTJSONErrorCodes,
	type Snowflake,
} from "@discordjs/core";
import { DiscordAPIError } from "@discordjs/rest";
import { Snowflake as SapphireSnowflake } from "@sapphire/snowflake";
import { GUILD_CACHE } from "../caches/guilds.js";
import { cacheUser, fetchUser } from "../caches/users.js";
import { client } from "../discord.js";
import pino from "../pino.js";
import {
	type AuditLogCase,
	CASE_AUDIT_LOG_EVENTS,
	CaseType,
	caseFromAuditLogEntry,
	userTag,
} from "../utility/cases.js";
import { createCase, schedulePosting } from "./cases.js";
import {
	advanceLastAuditLogEntryId,
	clearLastAuditLogEntryId,
	getCaseSettings,
	initializeLastAuditLogEntryId,
} from "./guild-settings.js";

const AUDIT_LOG_PAGE_SIZE = 100 as const;

const RETRY_DELAY = 60_000 as const;

const MAXIMUM_RETRY_DELAY = 1_800_000 as const;

const queues = new Map<Snowflake, Promise<void>>();

/**
 * Servers that may have an unrecorded entry, and how many times in a row catching up has failed.
 */
const failures = new Map<Snowflake, number>();

const retryTimeouts = new Map<Snowflake, NodeJS.Timeout>();

function enqueue(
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

function cancelRetry(guildId: Snowflake) {
	clearTimeout(retryTimeouts.get(guildId));
	retryTimeouts.delete(guildId);
}

function retryCatchingUp(guildId: Snowflake, delay: number) {
	cancelRetry(guildId);
	retryTimeouts.set(
		guildId,
		setTimeout(() => catchUpAuditLog(guildId), delay),
	);
}

function handleEntryFailure(guildId: Snowflake, error: unknown) {
	pino.error({ error, guildId }, "Failed to record a case from the audit log.");

	if (!failures.has(guildId)) {
		failures.set(guildId, 0);
	}

	if (!retryTimeouts.has(guildId)) {
		retryCatchingUp(guildId, RETRY_DELAY);
	}
}

function handleCatchUpFailure(guildId: Snowflake, error: unknown) {
	const failureCount = (failures.get(guildId) ?? 0) + 1;
	failures.set(guildId, failureCount);

	if (error instanceof DiscordAPIError && error.status === 403) {
		pino.info({ guildId }, "Cannot read the audit log, so cases are not being recorded.");
	} else {
		pino.error({ error, failureCount, guildId }, "Failed to catch up on the audit log.");
	}

	retryCatchingUp(guildId, Math.min(RETRY_DELAY * 2 ** (failureCount - 1), MAXIMUM_RETRY_DELAY));
}

async function fetchTimeoutEnd(guildId: Snowflake, userId: Snowflake, createdAt: Date) {
	try {
		const { communication_disabled_until } = await client.api.guilds.getMember(guildId, userId);

		if (!communication_disabled_until) {
			return null;
		}

		const timeoutEndsAt = new Date(communication_disabled_until);
		return timeoutEndsAt > createdAt ? timeoutEndsAt : null;
	} catch (error) {
		if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember) {
			return null;
		}

		throw error;
	}
}

async function recordCase(
	guildId: Snowflake,
	auditLogEntryId: Snowflake,
	auditLogCase: AuditLogCase,
	{
		lookUpTimeoutEnd,
		users,
	}: { lookUpTimeoutEnd: boolean; users: ReadonlyMap<Snowflake, APIUser> },
) {
	const user = users.get(auditLogCase.userId) ?? (await fetchUser(auditLogCase.userId));

	if (user?.bot) {
		return false;
	}

	return createCase({
		...auditLogCase,
		auditLogEntryId,
		guildId,
		timeoutEndsAt:
			auditLogCase.type === CaseType.Timeout &&
			auditLogCase.timeoutEndsAt === null &&
			lookUpTimeoutEnd
				? await fetchTimeoutEnd(guildId, auditLogCase.userId, auditLogCase.createdAt)
				: auditLogCase.timeoutEndsAt,
		username: user ? userTag(user) : null,
	});
}

export function handleAuditLogEntry(entry: GatewayGuildAuditLogEntryCreateDispatchData) {
	const auditLogCase = caseFromAuditLogEntry(entry);

	if (!auditLogCase) {
		return;
	}

	const guildId = entry.guild_id;

	enqueue(
		guildId,
		async () => {
			if (!(await getCaseSettings(guildId))?.case_log_channel_id) {
				return;
			}

			if (
				await recordCase(guildId, entry.id, auditLogCase, {
					lookUpTimeoutEnd: true,
					users: new Map(),
				})
			) {
				schedulePosting(guildId);
			}

			// Once an entry fails, only catching up may move past it, so it is retried.
			if (!failures.has(guildId)) {
				await advanceLastAuditLogEntryId(guildId, entry.id);
			}
		},
		(error) => handleEntryFailure(guildId, error),
	);
}

interface AuditLogEntries {
	readonly entries: readonly APIAuditLogEntry[];
	readonly users: ReadonlyMap<Snowflake, APIUser>;
}

async function fetchAuditLogEntriesAfter(
	guildId: Snowflake,
	after: Snowflake,
): Promise<AuditLogEntries> {
	const entries: APIAuditLogEntry[] = [];
	const users = new Map<Snowflake, APIUser>();

	for (const actionType of CASE_AUDIT_LOG_EVENTS) {
		let pageAfter = after;

		for (;;) {
			const auditLog = await client.api.guilds.getAuditLogs(guildId, {
				action_type: actionType,
				after: pageAfter,
				limit: AUDIT_LOG_PAGE_SIZE,
			});

			for (const user of auditLog.users) {
				users.set(user.id, user);
			}

			let newestEntryId: Snowflake | null = null;

			for (const entry of auditLog.audit_log_entries) {
				entries.push(entry);

				if (newestEntryId === null || SapphireSnowflake.compare(entry.id, newestEntryId) === 1) {
					newestEntryId = entry.id;
				}
			}

			if (auditLog.audit_log_entries.length < AUDIT_LOG_PAGE_SIZE || newestEntryId === null) {
				break;
			}

			pageAfter = newestEntryId;
		}
	}

	entries.sort((a, b) => SapphireSnowflake.compare(a.id, b.id));
	return { entries, users };
}

async function catchUp(guildId: Snowflake) {
	const caseSettings = GUILD_CACHE.has(guildId) ? await getCaseSettings(guildId) : undefined;

	if (!caseSettings?.case_log_channel_id) {
		return;
	}

	if (caseSettings.last_audit_log_entry_id === null) {
		await initializeLastAuditLogEntryId(guildId);
		return;
	}

	const { entries, users } = await fetchAuditLogEntriesAfter(
		guildId,
		caseSettings.last_audit_log_entry_id,
	);

	for (const user of users.values()) {
		cacheUser(user);
	}

	const cases = entries.flatMap((entry) => {
		const auditLogCase = caseFromAuditLogEntry(entry);
		return auditLogCase ? [{ auditLogCase, entryId: entry.id }] : [];
	});

	// A user's current timeout can only be from their latest one.
	const latestTimeoutEntryIds = new Map(
		cases
			.filter(({ auditLogCase }) => auditLogCase.type === CaseType.Timeout)
			.map(({ auditLogCase, entryId }) => [auditLogCase.userId, entryId] as const),
	);

	for (const { auditLogCase, entryId } of cases) {
		await recordCase(guildId, entryId, auditLogCase, {
			lookUpTimeoutEnd: latestTimeoutEntryIds.get(auditLogCase.userId) === entryId,
			users,
		});
	}

	const newestEntry = entries.at(-1);

	if (newestEntry) {
		await advanceLastAuditLogEntryId(guildId, newestEntry.id);
	}

	schedulePosting(guildId);
}

export function catchUpAuditLog(guildId: Snowflake) {
	cancelRetry(guildId);

	enqueue(
		guildId,
		async () => {
			await catchUp(guildId);
			failures.delete(guildId);
			cancelRetry(guildId);
		},
		(error) => handleCatchUpFailure(guildId, error),
	);
}

export function forgetAuditLog(guildId: Snowflake) {
	cancelRetry(guildId);
	failures.delete(guildId);

	enqueue(
		guildId,
		async () => clearLastAuditLogEntryId(guildId),
		(error) =>
			pino.error({ error, guildId }, "Failed to forget where the audit log was read up to."),
	);
}
