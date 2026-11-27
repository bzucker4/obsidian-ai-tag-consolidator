import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import { testConnection } from './ai-client';
import { DEFAULT_GROUP_OPTIONS, GroupOptions } from './tags';
import type AiTagConsolidatorPlugin from './main';

export interface AiTagConsolidatorSettings extends GroupOptions {
	/** Comma-separated folders whose notes are left out of the scan. */
	excludeFolders: string;
	/** Run the AI pass on every scan, not only from the AI command. */
	useAi: boolean;
	apiKey: string;
	baseUrl: string;
	model: string;
	/** The most-used tags sent to the AI, to keep requests small. */
	maxTagsForAi: number;
}

/** Enough for most vaults while keeping the request well inside small model context windows. */
export const DEFAULT_MAX_TAGS_FOR_AI = 400;

export const DEFAULT_SETTINGS: AiTagConsolidatorSettings = {
	...DEFAULT_GROUP_OPTIONS,
	excludeFolders: '',
	useAi: false,
	apiKey: '',
	baseUrl: 'https://api.openai.com/v1',
	model: 'gpt-4o-mini',
	maxTagsForAi: DEFAULT_MAX_TAGS_FOR_AI,
};

interface Preset {
	label: string;
	baseUrl: string;
	model: string;
}

const PRESETS: readonly Preset[] = [
	{ label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
	{ label: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3' },
	{ label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
];

/** Slider range for the fuzzy similarity. Below 0.75 too many unrelated tags match. */
const THRESHOLD_MIN = 0.75;
const THRESHOLD_MAX = 0.98;
const THRESHOLD_STEP = 0.01;

type BooleanKey = 'caseVariants' | 'pluralVariants' | 'separatorVariants' | 'fuzzy' | 'useAi';

interface ToggleRow {
	key: BooleanKey;
	name: string;
	desc: string;
}

const RULE_TOGGLES: readonly ToggleRow[] = [
	{ key: 'caseVariants', name: 'Case variants', desc: 'Group #Idea and #idea.' },
	{ key: 'pluralVariants', name: 'Singular and plural', desc: 'Group #idea and #ideas, #story and #stories.' },
	{ key: 'separatorVariants', name: 'Hyphens and underscores', desc: 'Group #to-do, #to_do and #todo.' },
	{ key: 'fuzzy', name: 'Close spellings', desc: 'Group tags one typo apart, like #javascript and #javascrip.' },
];

export class AiTagConsolidatorSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: AiTagConsolidatorPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const settings = this.plugin.settings;

		new Setting(containerEl).setName('Matching').setHeading();
		RULE_TOGGLES.forEach((row) => this.addToggle(row));

		new Setting(containerEl)
			.setName('Spelling similarity')
			.setDesc('How close two spellings must be to group them. Higher is stricter.')
			.addSlider((slider) =>
				slider
					.setLimits(THRESHOLD_MIN, THRESHOLD_MAX, THRESHOLD_STEP)
					.setValue(settings.threshold)
					.onChange(async (value) => {
						settings.threshold = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Excluded folders')
			.setDesc('Comma-separated. Notes in these folders are not scanned or changed.')
			.addText((text) =>
				text
					.setPlaceholder('Templates, Archive')
					.setValue(settings.excludeFolders)
					.onChange(async (value) => {
						settings.excludeFolders = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName('AI').setHeading();
		containerEl.createEl('p', {
			text: 'The AI pass finds synonyms the rules miss, like #todo and #tasks. Only tag names are sent, never note content.',
			cls: 'setting-item-description',
		});

		this.addToggle({ key: 'useAi', name: 'Use AI on every scan', desc: 'Otherwise the AI pass runs only from its own command.' });

		const presets = new Setting(containerEl).setName('Quick presets').setDesc('Fill in a common endpoint.');
		PRESETS.forEach((preset) =>
			presets.addButton((btn) =>
				btn.setButtonText(preset.label).onClick(async () => {
					settings.baseUrl = preset.baseUrl;
					settings.model = preset.model;
					await this.plugin.saveSettings();
					this.display();
				}),
			),
		);

		new Setting(containerEl)
			.setName('API key')
			.setDesc('Leave empty for local endpoints that do not need a key.')
			.addText((text) => {
				text.inputEl.setAttribute('type', 'password');
				text
					.setPlaceholder('sk-...')
					.setValue(settings.apiKey)
					.onChange(async (value) => {
						settings.apiKey = value.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('Base URL')
			.setDesc('Any endpoint that speaks the chat completions format.')
			.addText((text) =>
				text.setValue(settings.baseUrl).onChange(async (value) => {
					settings.baseUrl = value.trim();
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl).setName('Model').addText((text) =>
			text.setValue(settings.model).onChange(async (value) => {
				settings.model = value.trim();
				await this.plugin.saveSettings();
			}),
		);

		new Setting(containerEl)
			.setName('Most tags sent to the AI')
			.setDesc('Your most-used tags are sent first.')
			.addText((text) =>
				text.setValue(String(settings.maxTagsForAi)).onChange(async (value) => {
					const parsed = Number.parseInt(value, 10);
					if (Number.isFinite(parsed) && parsed > 1) {
						settings.maxTagsForAi = parsed;
						await this.plugin.saveSettings();
					}
				}),
			);

		new Setting(containerEl)
			.setName('Test connection')
			.setDesc('Send a tiny request to check the endpoint, key and model.')
			.addButton((btn) =>
				btn.setButtonText('Test').onClick(async () => {
					const result = await testConnection(settings);
					new Notice(result);
				}),
			);
	}

	private addToggle(row: ToggleRow): void {
		new Setting(this.containerEl)
			.setName(row.name)
			.setDesc(row.desc)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings[row.key]).onChange(async (value) => {
					this.plugin.settings[row.key] = value;
					await this.plugin.saveSettings();
				}),
			);
	}
}
