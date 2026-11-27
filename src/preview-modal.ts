import { App, Modal, Setting } from 'obsidian';
import { TagGroup } from './tags';

/** What the user chose for one group in the preview. */
interface GroupChoice {
	group: TagGroup;
	include: boolean;
	canonical: string;
}

const SOURCE_LABEL: Record<TagGroup['source'], string> = {
	rules: '',
	ai: 'Suggested by AI',
	both: 'Matched by rules and AI',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Lists each group of near-duplicate tags. Nothing changes until the user presses Merge. */
export class PreviewModal extends Modal {
	private choices: GroupChoice[];

	constructor(
		app: App,
		groups: readonly TagGroup[],
		private readonly scopeLabel: string,
		private readonly onMerge: (selected: { canonical: string; members: TagGroup['members'] }[]) => Promise<void>,
	) {
		super(app);
		this.choices = groups.map((group) => ({ group, include: true, canonical: group.canonical }));
	}

	onOpen(): void {
		this.titleEl.setText('Duplicate tags');
		this.modalEl.addClass('ai-tag-consolidator-modal');
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();

		if (this.choices.length === 0) {
			contentEl.createEl('p', { text: `No duplicate tags found in ${this.scopeLabel}.` });
			return;
		}

		const selected = this.choices.filter((c) => c.include);
		const notes = selected.reduce(
			(sum, c) => sum + c.group.members.filter((m) => m.tag !== c.canonical).reduce((s, m) => s + m.count, 0),
			0,
		);

		new Setting(contentEl)
			.setName(`${plural(this.choices.length, 'group')} of duplicate tags in ${this.scopeLabel}`)
			.setDesc(
				selected.length === 0
					? 'Turn on the groups you want to merge.'
					: `Merging ${plural(selected.length, 'group')} edits up to ${plural(notes, 'note')}. You can undo it afterwards.`,
			)
			.addButton((btn) =>
				btn
					.setButtonText(`Merge ${plural(selected.length, 'group')}`)
					.setCta()
					.setDisabled(selected.length === 0)
					.onClick(async () => {
						btn.setDisabled(true);
						this.close();
						await this.onMerge(selected.map((c) => ({ canonical: c.canonical, members: c.group.members })));
					}),
			);

		this.choices.forEach((choice, index) => this.renderGroup(contentEl, choice, index));
	}

	/** Replace one group's choice and redraw. */
	private update(index: number, change: Partial<GroupChoice>): void {
		this.choices = this.choices.map((c, i) => (i === index ? { ...c, ...change } : c));
		this.render();
	}

	private renderGroup(parent: HTMLElement, choice: GroupChoice, index: number): void {
		const { group } = choice;
		const merging = group.members.filter((m) => m.tag !== choice.canonical);
		const row = new Setting(parent).setName(`#${choice.canonical}`);
		const desc = row.descEl;
		desc.empty();
		desc.createSpan({ text: 'Merges ' + merging.map((m) => `#${m.tag} (${plural(m.count, 'note')})`).join(', ') });
		const label = SOURCE_LABEL[group.source];
		if (label !== '') desc.createSpan({ text: label, cls: 'ai-tag-consolidator-badge' });

		row.addDropdown((dropdown) => {
			group.members.forEach((m) => dropdown.addOption(m.tag, `#${m.tag}`));
			dropdown.setValue(choice.canonical).onChange((value) => this.update(index, { canonical: value }));
		});
		row.addToggle((toggle) =>
			toggle
				.setTooltip('Include this group')
				.setValue(choice.include)
				.onChange((value) => this.update(index, { include: value })),
		);
	}
}
