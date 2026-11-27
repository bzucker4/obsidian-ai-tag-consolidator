import { normalizePath, Notice, Plugin } from 'obsidian';
import { fetchAiGroups } from './ai-client';
import { PreviewModal } from './preview-modal';
import { AiTagConsolidatorSettings, AiTagConsolidatorSettingTab, DEFAULT_SETTINGS } from './settings';
import { buildRenames, groupTags, TagGroup } from './tags';
import { collectTagStats, mergeTags, notesToScan, undoMerge, UndoLog } from './vault';

const UNDO_FILE = 'last-merge.json';
/** How long a result notice stays up, in milliseconds. */
const RESULT_NOTICE_MS = 8000;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default class AiTagConsolidatorPlugin extends Plugin {
	settings: AiTagConsolidatorSettings = DEFAULT_SETTINGS;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.addCommand({
			id: 'find-duplicate-tags',
			name: 'Find duplicate tags',
			callback: () => void this.scan(this.settings.useAi),
		});

		this.addCommand({
			id: 'find-duplicate-tags-with-ai',
			name: 'Find duplicate tags with AI',
			callback: () => void this.scan(true),
		});

		this.addCommand({
			id: 'undo-last-merge',
			name: 'Undo last merge',
			callback: () => void this.undo(),
		});

		this.addRibbonIcon('tags', 'Find duplicate tags', () => void this.scan(this.settings.useAi));
		this.addSettingTab(new AiTagConsolidatorSettingTab(this.app, this));
	}

	async loadSettings(): Promise<void> {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<AiTagConsolidatorSettings> | null) };
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private get undoPath(): string {
		return normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}/${UNDO_FILE}`);
	}

	private async scan(withAi: boolean): Promise<void> {
		const files = notesToScan(this.app, this.settings.excludeFolders);
		const stats = collectTagStats(this.app, files);
		const aiGroups = withAi ? await this.tryAi(stats) : [];
		const groups = groupTags(stats, this.settings, aiGroups ?? []);
		new PreviewModal(this.app, groups, 'your vault', (selected) => this.merge(selected)).open();
	}

	/** Run the AI pass. On failure, say why and fall back to the rule-based groups. */
	private async tryAi(stats: Parameters<typeof fetchAiGroups>[1]): Promise<string[][] | null> {
		const working = new Notice('Asking the AI about your tags…', 0);
		try {
			return await fetchAiGroups(this.settings, stats);
		} catch (error) {
			new Notice(`${error instanceof Error ? error.message : String(error)} Showing rule-based matches only.`, RESULT_NOTICE_MS);
			return null;
		} finally {
			working.hide();
		}
	}

	private async merge(selected: Pick<TagGroup, 'canonical' | 'members'>[]): Promise<void> {
		const renames = buildRenames(selected);
		const files = notesToScan(this.app, this.settings.excludeFolders);
		const result = await mergeTags(this.app, files, renames);
		if (result.changedNotes > 0) await this.app.vault.adapter.write(this.undoPath, JSON.stringify(result.log));
		const skipped = result.skippedTags > 0 ? ` ${plural(result.skippedTags, 'tag')} changed since the scan and were left alone.` : '';
		const undo = result.changedNotes > 0 ? ' Run "Undo last merge" to put them back.' : '';
		new Notice(`Merged ${plural(renames.size, 'tag')} in ${plural(result.changedNotes, 'note')}.${skipped}${undo}`, RESULT_NOTICE_MS);
	}

	private async undo(): Promise<void> {
		const adapter = this.app.vault.adapter;
		if (!(await adapter.exists(this.undoPath))) {
			new Notice('There is no merge to undo.');
			return;
		}
		const log = JSON.parse(await adapter.read(this.undoPath)) as UndoLog;
		const result = await undoMerge(this.app, log);
		await adapter.remove(this.undoPath);
		const left = [...result.changedSince, ...result.missing];
		const leftNote =
			left.length > 0 ? ` ${plural(left.length, 'note')} changed or moved since the merge and were left as they are: ${left.join(', ')}.` : '';
		new Notice(`Restored ${plural(result.restored, 'note')}.${leftNote}`, RESULT_NOTICE_MS);
	}
}
