import { App, CachedMetadata, normalizePath, parseFrontMatterTags, TFile } from 'obsidian';
import { applyEdits, FRONTMATTER_TAG_KEYS, planInlineEdits, renameTagList, stripHash, TagStat } from './tags';

/** One changed note, with its text before and after the merge, so the merge can be undone. */
export interface UndoEntry {
	path: string;
	before: string;
	after: string;
}

export interface UndoLog {
	createdAt: string;
	renames: [string, string][];
	entries: UndoEntry[];
}

export interface MergeResult {
	changedNotes: number;
	/** Inline tags that changed since the scan and were left alone. */
	skippedTags: number;
	log: UndoLog;
}

export interface UndoResult {
	restored: number;
	/** Notes edited since the merge, left as they are. */
	changedSince: string[];
	/** Notes deleted or moved since the merge. */
	missing: string[];
}

/** Parse the excluded-folders setting into folder prefixes. */
export function excludedPrefixes(setting: string): string[] {
	return setting
		.split(',')
		.map((f) => f.trim())
		.filter((f) => f !== '')
		.map((f) => normalizePath(f) + '/');
}

/** Markdown notes outside the excluded folders. */
export function notesToScan(app: App, excludeFolders: string): TFile[] {
	const prefixes = excludedPrefixes(excludeFolders);
	return app.vault.getMarkdownFiles().filter((f) => !prefixes.some((p) => f.path.startsWith(p)));
}

/** Every tag a note uses, inline or in frontmatter, written as it appears and without "#". */
export function tagsOf(cache: CachedMetadata | null): Set<string> {
	if (!cache) return new Set();
	const inline = (cache.tags ?? []).map((t) => stripHash(t.tag));
	const front = (parseFrontMatterTags(cache.frontmatter) ?? []).map(stripHash);
	return new Set([...inline, ...front].filter((t) => t !== ''));
}

/** How many notes use each tag. */
export function collectTagStats(app: App, files: readonly TFile[]): TagStat[] {
	const counts = files
		.flatMap((file) => [...tagsOf(app.metadataCache.getFileCache(file))])
		.reduce((map, tag) => map.set(tag, (map.get(tag) ?? 0) + 1), new Map<string, number>());
	return [...counts.entries()].map(([tag, count]) => ({ tag, count }));
}

async function mergeNote(app: App, file: TFile, renames: ReadonlyMap<string, string>): Promise<{ entry: UndoEntry | null; skipped: number }> {
	const cache = app.metadataCache.getFileCache(file);
	const inline = (cache?.tags ?? []).map((t) => ({ tag: t.tag, start: t.position.start.offset, end: t.position.end.offset }));
	const edits = planInlineEdits(inline, renames);
	const before = await app.vault.read(file);

	const inlineResult = applyEdits(before, edits);
	if (inlineResult.applied > 0) {
		await app.vault.process(file, (data) => applyEdits(data, edits).text);
	}

	const frontmatter = cache?.frontmatter ?? {};
	const frontmatterChanges = FRONTMATTER_TAG_KEYS.some((key) => renameTagList(frontmatter[key], renames) !== null);
	if (frontmatterChanges) {
		// processFrontMatter saves whatever is on the object it hands over, so the update has to be written onto it.
		await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			const updates = FRONTMATTER_TAG_KEYS.flatMap((key) => {
				const next = renameTagList(fm[key], renames);
				return next === null ? [] : [[key, next] as const];
			});
			Object.assign(fm, Object.fromEntries(updates));
		});
	}

	const after = await app.vault.read(file);
	return { entry: after === before ? null : { path: file.path, before, after }, skipped: edits.length - inlineResult.applied };
}

/** Rename tags across the given notes. Notes that don't use any renamed tag are not touched. */
export async function mergeTags(app: App, files: readonly TFile[], renames: ReadonlyMap<string, string>): Promise<MergeResult> {
	const affected = files.filter((file) => [...tagsOf(app.metadataCache.getFileCache(file))].some((t) => renames.has(t)));
	const results = await Promise.all(affected.map((file) => mergeNote(app, file, renames)));
	const entries = results.flatMap((r) => (r.entry === null ? [] : [r.entry]));
	return {
		changedNotes: entries.length,
		skippedTags: results.reduce((sum, r) => sum + r.skipped, 0),
		log: { createdAt: new Date().toISOString(), renames: [...renames.entries()], entries },
	};
}

/** Put notes back as they were before the merge, but only notes nobody has edited since. */
export async function undoMerge(app: App, log: UndoLog): Promise<UndoResult> {
	const outcomes = await Promise.all(
		log.entries.map(async (entry): Promise<'restored' | 'changed' | 'missing'> => {
			const file = app.vault.getAbstractFileByPath(entry.path);
			if (!(file instanceof TFile)) return 'missing';
			const current = await app.vault.read(file);
			if (current !== entry.after) return 'changed';
			await app.vault.process(file, (data) => (data === entry.after ? entry.before : data));
			return 'restored';
		}),
	);
	const pathsWith = (outcome: string) => log.entries.filter((_, i) => outcomes[i] === outcome).map((e) => e.path);
	return {
		restored: pathsWith('restored').length,
		changedSince: pathsWith('changed'),
		missing: pathsWith('missing'),
	};
}
