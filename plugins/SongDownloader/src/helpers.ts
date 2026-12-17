import { MediaItem, type redux } from "@luna/lib";
import { showOpenDialog, showSaveDialog } from "@luna/lib.native";
import { settings } from "./Settings";

import sanitize from "sanitize-filename";

export const getDownloadFolder = async () => {
	const { canceled, filePaths } = await showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
	if (!canceled) return filePaths[0];
};
export const getDownloadPath = async (defaultPath: string) => {
	const extension = defaultPath.match(/\.(\w+)$/)?.[1] ?? "*";
	const { canceled, filePath } = await showSaveDialog({
		defaultPath,
		filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
	});
	if (!canceled) return filePath;
};
export const getFileName = async (mediaItem: MediaItem, audioQuality?: redux.AudioQuality) => {
	let fileName = `${settings.pathFormat}.${await mediaItem.fileExtension(audioQuality)}`;
	const { tags } = await mediaItem.flacTags();
	for (const tag of MediaItem.availableTags) {
		let tagValue = tags[tag];
		if (Array.isArray(tagValue)) tagValue = tagValue[0];
		// Missing tags are removed, so a literal {tag} does not end up in the file name
		fileName = fileName.replaceAll(`{${tag}}`, sanitize(tagValue ?? ""));
	}
	const trackNumber = tags.trackNumber;
	// Pad to at least 2 digits, more if the album has 100+ tracks
	const width = Math.max(2, tags.totalTracks?.length ?? 0);
	fileName = fileName.replaceAll("{trackNumberPadded}", sanitize(trackNumber?.padStart(width, "0") ?? ""));
	return fileName;
};
