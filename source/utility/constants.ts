export const MEDIA_EXTENSIONS = [
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"bmp",
	"tif",
	"tiff",
	"avif",
	"mp4",
	"webm",
	"mov",
	"mkv",
	"avi",
	"m4v",
] as const;

export const CONFIGURATION_COMMAND_NAME = "configuration" as const;

export const CONFIGURATION_VIEW_SUBCOMMAND_NAME = "view" as const;

export const CONFIGURATION_ATTACHMENT_SPAM_SUBCOMMAND_NAME = "attachment-spam" as const;

export const CONFIGURATION_CASES_SUBCOMMAND_NAME = "cases" as const;

export const CONFIGURATION_MEMBER_LOG_SUBCOMMAND_NAME = "member-log" as const;

export const CONFIGURATION_ENABLED_OPTION_NAME = "enabled" as const;

export const CASES_MODAL_CUSTOM_ID = "cases" as const;

export const MEMBER_LOG_MODAL_CUSTOM_ID = "member-log" as const;

export const USER_ID_PLACEHOLDER = "{{userId}}" as const;

export const CASE_COMMAND_NAME = "case" as const;

export const CASE_VIEW_SUBCOMMAND_NAME = "view" as const;

export const CASE_EDIT_SUBCOMMAND_NAME = "edit" as const;

export const CASE_OPTION_NAME = "case" as const;

export const CASE_REASON_OPTION_NAME = "reason" as const;

export const CASE_POST_OPTION_NAME = "post" as const;

export const MAXIMUM_CASE_NUMBER = 2_147_483_647 as const;

export const MAXIMUM_REASON_LENGTH = 512 as const;

export const AVATAR_DOWNLOAD_SIZE = 128 as const;
