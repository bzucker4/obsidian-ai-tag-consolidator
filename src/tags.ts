/**
 * Pure tag logic: grouping near-duplicate tags, planning inline edits and
 * renaming frontmatter tag lists. Nothing here touches the vault, so it can be
 * unit tested in Node.
 */

/** A tag as it is written (without the leading "#") and how many notes use it. */
export interface TagStat {
	tag: string;
	count: number;
}

export type GroupSource = 'rules' | 'ai' | 'both';

export interface TagGroup {
	/** The tag every other member will be renamed to. */
	canonical: string;
	/** All tags in the group, the canonical one included, most used first. */
	members: TagStat[];
	/** What put the tags together: the string rules, the AI pass, or both. */
	source: GroupSource;
}

export interface GroupOptions {
	/** Treat #Idea and #idea as the same tag. */
	caseVariants: boolean;
	/** Treat #idea and #ideas as the same tag. */
	pluralVariants: boolean;
	/** Treat #to-do, #to_do and #todo as the same tag. */
	separatorVariants: boolean;
	/** Also group tags whose spelling is very close, like #reciepe and #recipe. */
	fuzzy: boolean;
	/** Similarity (0 to 1) two tags need for the fuzzy match. */
	threshold: number;
}

/** Default fuzzy similarity: one typo in an eight-letter tag passes, #planning vs #planting (0.875) does not. */
export const DEFAULT_THRESHOLD = 0.88;

export const DEFAULT_GROUP_OPTIONS: GroupOptions = {
	caseVariants: true,
	pluralVariants: true,
	separatorVariants: true,
	fuzzy: true,
	threshold: DEFAULT_THRESHOLD,
};

/** Tags shorter than this never fuzzy-match, so #cat and #car stay apart. */
export const MIN_FUZZY_LENGTH = 5;

/** Fuzzy matches allow at most this difference in length. */
export const MAX_FUZZY_LENGTH_GAP = 2;

/** Words this short are never singularized, so #gas and #bus stay as they are. */
const MIN_PLURAL_LENGTH = 4;

/** Strip a leading "#" and surrounding whitespace. */
export function stripHash(tag: string): string {
	// A "#" at the very start: matches "#idea" (strips "#"), rejects "id#ea" (left as is).
	// https://regex101.com/?regex=%5E%23&testString=%23idea
	return tag.trim().replace(/^#/, '');
}

interface PluralRule {
	/** Lowercase ending that marks the plural. */
	suffix: string;
	/** What the ending becomes, or null to keep the word as it is. */
	singular: string | null;
}

/** Checked in order; the first matching ending wins. */
const PLURAL_RULES: readonly PluralRule[] = [
	{ suffix: 'ies', singular: 'y' },
	{ suffix: 'ss', singular: null },
	{ suffix: 'us', singular: null },
	{ suffix: 'is', singular: null },
	{ suffix: 'ches', singular: 'ch' },
	{ suffix: 'shes', singular: 'sh' },
	{ suffix: 'sses', singular: 'ss' },
	{ suffix: 'xes', singular: 'x' },
	{ suffix: 'zes', singular: 'z' },
	{ suffix: 's', singular: '' },
];

/** A rough English singular: ideas → idea, stories → story, boxes → box. Leaves status, analysis and class alone. */
export function singularize(word: string): string {
	if (word.length < MIN_PLURAL_LENGTH) return word;
	const lower = word.toLowerCase();
	const rule = PLURAL_RULES.find((r) => lower.endsWith(r.suffix));
	if (!rule || rule.singular === null) return word;
	const ending = word === word.toUpperCase() ? rule.singular.toUpperCase() : rule.singular;
	return word.slice(0, word.length - rule.suffix.length) + ending;
}

/** The key two tags must share to be grouped by the rules. Nested tags are compared segment by segment. */
export function tagKey(tag: string, options: GroupOptions): string {
	return tag
		.split('/')
		.map((segment) => {
			const cased = options.caseVariants ? segment.toLowerCase() : segment;
			// Hyphens and underscores: matches "-" in "to-do" and "_" in "to_do", rejects "todo".
			// https://regex101.com/?regex=%5B-_%5D&testString=to-do%20to_do%20todo
			const joined = options.separatorVariants ? cased.replace(/[-_]/g, '') : cased;
			return options.pluralVariants ? singularize(joined) : joined;
		})
		.join('/');
}

/** Levenshtein distance between two strings, computed one row at a time. */
export function editDistance(a: string, b: string): number {
	if (a === b) return 0;
	const first = Array.from({ length: b.length + 1 }, (_, j) => j);
	const last = [...a].reduce<number[]>(
		(prev, charA, i) =>
			[...b].reduce<number[]>(
				(row, charB, j) => [...row, Math.min(prev[j + 1] + 1, row[j] + 1, prev[j] + (charA === charB ? 0 : 1))],
				[i + 1],
			),
		first,
	);
	return last[b.length];
}

/** Similarity from 0 (nothing alike) to 1 (identical). */
export function similarity(a: string, b: string): number {
	const longest = Math.max(a.length, b.length);
	return longest === 0 ? 1 : 1 - editDistance(a, b) / longest;
}

// Runs of digits: matches "1" in "q1" and "2025" in "2025-goals", rejects "goals".
// https://regex101.com/?regex=%5Cd%2B&testString=q1%202025-goals%20goals
const digitsOf = (s: string) => (s.match(/\d+/g) ?? []).join(',');

/** Whether two rule keys are close enough to fuzzy-match. Tags that differ in their numbers (#q1, #q2, #2025) never match. */
export function fuzzyMatch(a: string, b: string, threshold: number): boolean {
	if (a === b) return true;
	if (Math.min(a.length, b.length) < MIN_FUZZY_LENGTH) return false;
	if (Math.abs(a.length - b.length) > MAX_FUZZY_LENGTH_GAP) return false;
	if (a.split('/').length !== b.split('/').length) return false;
	if (digitsOf(a) !== digitsOf(b)) return false;
	return similarity(a, b) >= threshold;
}

const isLower = (tag: string) => Number(tag === tag.toLowerCase());

/** The member to rename everything to: most used, then all lowercase, then shortest, then alphabetical. */
export function pickCanonical(members: readonly TagStat[]): string {
	const sorted = [...members].sort(
		(x, y) =>
			y.count - x.count || isLower(y.tag) - isLower(x.tag) || x.tag.length - y.tag.length || x.tag.localeCompare(y.tag),
	);
	return sorted[0].tag;
}

/** A link between two tags (by index) and whether the AI pass made it. */
interface Link {
	a: number;
	b: number;
	fromAi: boolean;
}

const SOURCES: Record<string, GroupSource> = { 'true,true': 'both', 'true,false': 'ai', 'false,true': 'rules', 'false,false': 'rules' };
const sourceOf = (ai: boolean, rules: boolean): GroupSource => SOURCES[`${ai},${rules}`];

/** Connected components of `size` nodes joined by `links`, each with whether rules, AI, or both joined it. */
function components(size: number, links: readonly Link[]): { ids: number[]; source: GroupSource }[] {
	// Each node starts in its own component; a link merges the two components it touches.
	const initial = Array.from({ length: size }, (_, i) => ({ ids: [i], ai: false, rules: false }));
	const owner = Array.from({ length: size }, (_, i) => i);
	const comps = links.reduce((acc, link) => {
		const ca = owner[link.a];
		const cb = owner[link.b];
		const target = acc[ca];
		const merged = {
			ids: ca === cb ? target.ids : [...target.ids, ...acc[cb].ids],
			ai: target.ai || acc[cb].ai || link.fromAi,
			rules: target.rules || acc[cb].rules || !link.fromAi,
		};
		if (ca !== cb) acc[cb].ids.forEach((id) => (owner[id] = ca));
		const emptied = ca === cb ? -1 : cb;
		return acc.map((c, i) => {
			if (i === ca) return merged;
			if (i === emptied) return { ids: [], ai: false, rules: false };
			return c;
		});
	}, initial);
	return comps
		.filter((c) => c.ids.length > 0)
		.map((c) => ({ ids: c.ids, source: sourceOf(c.ai, c.rules) }));
}

const total = (g: TagGroup) => g.members.reduce((sum, m) => sum + m.count, 0);

/**
 * Group tags that look like the same tag. `aiGroups` are extra groups of tag
 * names from the AI pass; names that aren't in `stats` are ignored.
 * Returns only groups with two or more tags, largest first.
 */
export function groupTags(stats: readonly TagStat[], options: GroupOptions, aiGroups: readonly string[][] = []): TagGroup[] {
	const index = new Map(stats.map((s, i) => [s.tag, i]));
	const keys = stats.map((s) => tagKey(s.tag, options));

	// One representative index per distinct key; every other tag with that key links to it.
	const firstByKey = keys.reduce((map, key, i) => (map.has(key) ? map : map.set(key, i)), new Map<string, number>());
	const keyLinks: Link[] = keys.flatMap((key, i) => {
		const first = firstByKey.get(key) ?? i;
		return first === i ? [] : [{ a: first, b: i, fromAi: false }];
	});

	const distinct = [...firstByKey.entries()];
	const fuzzyLinks: Link[] = options.fuzzy
		? distinct.flatMap(([keyA, a], i) =>
				distinct
					.slice(i + 1)
					.filter(([keyB]) => fuzzyMatch(keyA, keyB, options.threshold))
					.map(([, b]) => ({ a, b, fromAi: false })),
			)
		: [];

	const aiLinks: Link[] = aiGroups.flatMap((group) => {
		const ids = [...new Set(group.map((t) => index.get(stripHash(t))).filter((i): i is number => i !== undefined))];
		return ids.slice(1).map((b) => ({ a: ids[0], b, fromAi: true }));
	});

	return components(stats.length, [...keyLinks, ...fuzzyLinks, ...aiLinks])
		.filter((c) => c.ids.length > 1)
		.map((c) => {
			const members = c.ids.map((i) => stats[i]).sort((x, y) => y.count - x.count || x.tag.localeCompare(y.tag));
			return { canonical: pickCanonical(members), members, source: c.source };
		})
		.sort((x, y) => total(y) - total(x) || x.canonical.localeCompare(y.canonical));
}

/** Old tag → new tag, for every member of every group that isn't already the canonical tag. */
export function buildRenames(groups: readonly Pick<TagGroup, 'canonical' | 'members'>[]): Map<string, string> {
	return new Map(
		groups.flatMap((group) =>
			group.members.filter((m) => m.tag !== group.canonical).map((m): [string, string] => [m.tag, group.canonical]),
		),
	);
}

/** A text replacement at a known offset, applied only if the text there is still `expected`. */
export interface Edit {
	start: number;
	end: number;
	expected: string;
	replacement: string;
}

/** An inline tag from Obsidian's metadata cache: "#tag" and its offsets. */
export interface InlineTag {
	tag: string;
	start: number;
	end: number;
}

/** Edits that rename the inline tags found in `renames`. */
export function planInlineEdits(tags: readonly InlineTag[], renames: ReadonlyMap<string, string>): Edit[] {
	return tags.flatMap((t) => {
		const next = renames.get(stripHash(t.tag));
		return next === undefined ? [] : [{ start: t.start, end: t.end, expected: t.tag, replacement: '#' + next }];
	});
}

/** Apply edits back to front. Edits whose text no longer matches, or that overlap a later one, are skipped. */
export function applyEdits(text: string, edits: readonly Edit[]): { text: string; applied: number } {
	const ordered = [...edits].sort((a, b) => b.start - a.start);
	return ordered.reduce(
		(acc, edit) => {
			if (edit.end > acc.lastStart || acc.text.slice(edit.start, edit.end) !== edit.expected) return acc;
			return {
				text: acc.text.slice(0, edit.start) + edit.replacement + acc.text.slice(edit.end),
				applied: acc.applied + 1,
				lastStart: edit.start,
			};
		},
		{ text, applied: 0, lastStart: Infinity },
	);
}

/** Rename and dedupe a list of tag strings. Non-string items are kept as they are. */
function renameArray(value: readonly unknown[], renames: ReadonlyMap<string, string>): unknown[] | null {
	const result = value.reduce<{ out: unknown[]; seen: Set<string>; changed: boolean }>(
		(acc, item) => {
			if (typeof item !== 'string') return { ...acc, out: [...acc.out, item] };
			const bare = stripHash(item);
			const next = renames.get(bare);
			const key = (next ?? bare).toLowerCase();
			if (acc.seen.has(key)) return { ...acc, changed: true };
			const written = next === undefined ? item : (item.trim().startsWith('#') ? '#' : '') + next;
			return { out: [...acc.out, written], seen: new Set([...acc.seen, key]), changed: acc.changed || next !== undefined };
		},
		{ out: [], seen: new Set<string>(), changed: false },
	);
	return result.changed ? result.out : null;
}

/**
 * Rename tags in a frontmatter `tags` value, which may be a list or a comma
 * or space separated string. Keeps the same shape, drops duplicates the merge
 * creates, and returns null when nothing changed.
 */
export function renameTagList(value: unknown, renames: ReadonlyMap<string, string>): unknown {
	if (Array.isArray(value)) return renameArray(value, renames);
	if (typeof value !== 'string') return null;
	// Commas and whitespace between tags: matches ", " in "a, b" and " " in "a b", rejects "a-b".
	// https://regex101.com/?regex=%5B%2C%5Cs%5D%2B&testString=a%2C%20b%20a%20b%20a-b
	const parts = value.split(/[,\s]+/).filter((p) => p !== '');
	const renamed = renameArray(parts, renames);
	return renamed === null ? null : renamed.join(value.includes(',') ? ', ' : ' ');
}

/** Frontmatter keys Obsidian reads tags from. */
export const FRONTMATTER_TAG_KEYS = ['tags', 'tag'] as const;
