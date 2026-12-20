import { Collection } from "@discordjs/collection";
import { type APIUser, RESTJSONErrorCodes, type Snowflake } from "@discordjs/core";
import { DiscordAPIError } from "@discordjs/rest";
import { client } from "../discord.js";

interface CachedUser {
	readonly expiresAt: number;
	readonly user: APIUser;
}

const USER_CACHE_LIFETIME = 900_000 as const;

const USER_CACHE_MAXIMUM_SIZE = 1_000 as const;

const USER_CACHE = new Collection<Snowflake, CachedUser>();

let currentUserId: Snowflake | null = null;

export function getCurrentUserId() {
	return currentUserId;
}

export function setCurrentUserId(userId: Snowflake) {
	currentUserId = userId;
}

export function cacheUser(user: APIUser) {
	USER_CACHE.delete(user.id);

	if (USER_CACHE.size >= USER_CACHE_MAXIMUM_SIZE) {
		const now = Date.now();
		USER_CACHE.sweep(({ expiresAt }) => expiresAt <= now);
		const oldestUserId = USER_CACHE.firstKey();

		if (USER_CACHE.size >= USER_CACHE_MAXIMUM_SIZE && oldestUserId !== undefined) {
			USER_CACHE.delete(oldestUserId);
		}
	}

	USER_CACHE.set(user.id, { expiresAt: Date.now() + USER_CACHE_LIFETIME, user });
}

export async function fetchUser(userId: Snowflake) {
	const cached = USER_CACHE.get(userId);

	if (cached && cached.expiresAt > Date.now()) {
		return cached.user;
	}

	try {
		const user = await client.api.users.get(userId);
		cacheUser(user);
		return user;
	} catch (error) {
		if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownUser) {
			return null;
		}

		throw error;
	}
}
