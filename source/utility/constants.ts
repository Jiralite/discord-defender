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

export const CONFIGURATION_ATTACHMENT_SPAM_OPTION_NAME = "attachment-spam" as const;

export const CONFIGURATION_CASES_OPTION_NAME = "cases" as const;

export const CONFIGURATION_CASE_LOG_CHANNEL_OPTION_NAME = "case-log-channel" as const;

export const CASE_COMMAND_NAME = "case" as const;

export const CASE_VIEW_SUBCOMMAND_NAME = "view" as const;

export const CASE_EDIT_SUBCOMMAND_NAME = "edit" as const;

export const CASE_OPTION_NAME = "case" as const;

export const CASE_REASON_OPTION_NAME = "reason" as const;

export const CASE_POST_OPTION_NAME = "post" as const;

export const MAXIMUM_CASE_NUMBER = 2_147_483_647 as const;

export const MAXIMUM_REASON_LENGTH = 512 as const;
