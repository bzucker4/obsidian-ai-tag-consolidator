import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { App } from 'obsidian';
import { TFile } from './setup/obsidian-stub';
import { collectTagStats, excludedPrefixes, mergeTags, notesToScan, undoMerge } from '../src/vault';

/**
 * A tiny in-memory vault. Frontmatter is written as `tags: <JSON array>` so the
 * fake metadata cache can parse it without a YAML library.
 */
// Frontmatter block: matches "---\ntags: [...]\n---\n" at the start of a note, rejects a note without one.
// https://regex101.com/?regex=%5E---%5Cntags%3A%20(.*)%5Cn---%5Cn&testString=---%0Atags%3A%20%5B%22a%22%5D%0A---%0Abody
const FRONTMATTER = /^---\ntags: (.*)\n---\n/;
// Inline tags: matches "#idea" and "#to-do/later", rejects "# Heading" (space after the hash).
// https://regex101.com/?regex=%23%5B%5Cw%2F-%5D%2B&testString=%23idea%20%23to-do%2Flater%20%23%20Heading
const INLINE_TAG = /#[\w/-]+/g;

function fakeVault(notes: Record<string, string>) {
	const files = new Map(Object.keys(notes).map((path) => [path, new TFile(path)]));
	const contents = new Map(Object.entries(notes));

	const cacheOf = (file: TFile) => {
		const text = contents.get(file.path) ?? '';
		const fm = FRONTMATTER.exec(text);
		const bodyStart = fm ? fm[0].length : 0;
		const tags = [...text.slice(bodyStart).matchAll(INLINE_TAG)].map((m) => ({
			tag: m[0],
			position: { start: { offset: bodyStart + (m.index ?? 0) }, end: { offset: bodyStart + (m.index ?? 0) + m[0].length } },
		}));
		return { tags, frontmatter: fm ? { tags: JSON.parse(fm[1]) as unknown } : undefined };
	};

	const app = {
		vault: {
			configDir: '.obsidian',
			getMarkdownFiles: () => [...files.values()],
			getAbstractFileByPath: (path: string) => files.get(path) ?? null,
			read: async (file: TFile) => contents.get(file.path) ?? '',
			process: async (file: TFile, fn: (data: string) => string) => {
				const next = fn(contents.get(file.path) ?? '');
				contents.set(file.path, next);
				return next;
			},
		},
		metadataCache: { getFileCache: (file: TFile) => cacheOf(file) },
		fileManager: {
			processFrontMatter: async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
				const text = contents.get(file.path) ?? '';
				const match = FRONTMATTER.exec(text);
				const fm: Record<string, unknown> = match ? { tags: JSON.parse(match[1]) as unknown } : {};
				fn(fm);
				const body = match ? text.slice(match[0].length) : text;
				contents.set(file.path, `---\ntags: ${JSON.stringify(fm.tags)}\n---\n${body}`);
			},
		},
	};
	return { app: app as unknown as App, contents, files };
}

const NOTES = {
	'a.md': '---\ntags: ["ideas","books"]\n---\nDraft #ideas and #todo.\n',
	'b.md': 'Plain note with #Idea in it and `#ideas` in code.\n',
	'c.md': 'Nothing to change here #books\n',
	'Templates/t.md': 'Template #ideas\n',
};

const renames = new Map([
	['ideas', 'idea'],
	['Idea', 'idea'],
]);

test('excludedPrefixes parses the folder setting', () => {
	assert.deepEqual(excludedPrefixes(' Templates , Archive/Old/ ,'), ['Templates/', 'Archive/Old/']);
	assert.deepEqual(excludedPrefixes(''), []);
});

test('collectTagStats counts notes per tag, inline and frontmatter, outside excluded folders', () => {
	const { app } = fakeVault(NOTES);
	const files = notesToScan(app, 'Templates');
	const counts = Object.fromEntries(collectTagStats(app, files).map((s) => [s.tag, s.count]));
	// b.md's `#ideas` inside backticks is still caught by this simple fake cache; Obsidian's real cache skips code.
	const TWO_NOTES = 2;
	assert.deepEqual(counts, { ideas: TWO_NOTES, books: TWO_NOTES, todo: 1, Idea: 1 });
});

test('mergeTags rewrites inline and frontmatter tags, skips untouched notes and excluded folders', async () => {
	const { app, contents } = fakeVault(NOTES);
	const result = await mergeTags(app, notesToScan(app, 'Templates'), renames);
	assert.equal(contents.get('a.md'), '---\ntags: ["idea","books"]\n---\nDraft #idea and #todo.\n');
	assert.equal(contents.get('c.md'), NOTES['c.md']);
	assert.equal(contents.get('Templates/t.md'), NOTES['Templates/t.md']);
	assert.ok(contents.get('b.md')?.startsWith('Plain note with #idea in it'));
	assert.deepEqual(result.log.entries.map((e) => e.path).sort(), ['a.md', 'b.md']);
	assert.equal(result.changedNotes, result.log.entries.length);
	assert.equal(result.skippedTags, 0);
});

test('undoMerge restores untouched notes and leaves notes edited since the merge alone', async () => {
	const { app, contents } = fakeVault(NOTES);
	const { log } = await mergeTags(app, notesToScan(app, ''), renames);
	contents.set('b.md', 'Edited after the merge #idea\n');
	const result = await undoMerge(app, log);
	assert.equal(contents.get('a.md'), NOTES['a.md']);
	assert.equal(contents.get('Templates/t.md'), NOTES['Templates/t.md']);
	assert.equal(contents.get('b.md'), 'Edited after the merge #idea\n');
	assert.deepEqual(result.changedSince, ['b.md']);
	assert.deepEqual(result.missing, []);
	assert.equal(result.restored, log.entries.length - result.changedSince.length);
});

test('undoMerge reports notes that were deleted or moved', async () => {
	const { app, files } = fakeVault(NOTES);
	const { log } = await mergeTags(app, notesToScan(app, ''), renames);
	files.delete('a.md');
	const result = await undoMerge(app, log);
	assert.deepEqual(result.missing, ['a.md']);
});
