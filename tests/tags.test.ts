import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyEdits,
	buildRenames,
	DEFAULT_GROUP_OPTIONS,
	editDistance,
	fuzzyMatch,
	groupTags,
	pickCanonical,
	planInlineEdits,
	renameTagList,
	similarity,
	singularize,
	stripHash,
	tagKey,
	TagStat,
} from '../src/tags';

/** Note counts used in the fixtures: only their order matters. */
const FEW = 2;
const SOME = 3;
const MORE = 4;
const MANY = 9;
/** A similarity bar loose enough that only the length, depth and number guards can reject. */
const LOOSE = 0.5;
/** Three single-letter edits turn "kitten" into "sitting", and "" into "abc". */
const THREE_EDITS = 3;

const stats = (entries: Record<string, number>): TagStat[] => Object.entries(entries).map(([tag, count]) => ({ tag, count }));
const groupNames = (entries: Record<string, number>, options = DEFAULT_GROUP_OPTIONS, ai: string[][] = []) =>
	groupTags(stats(entries), options, ai).map((g) => g.members.map((m) => m.tag).sort());

test('stripHash removes only a leading hash', () => {
	assert.equal(stripHash('#idea'), 'idea');
	assert.equal(stripHash(' idea '), 'idea');
	assert.equal(stripHash('c#'), 'c#');
});

test('singularize handles common English plurals and leaves the rest', () => {
	assert.equal(singularize('ideas'), 'idea');
	assert.equal(singularize('stories'), 'story');
	assert.equal(singularize('boxes'), 'box');
	assert.equal(singularize('classes'), 'class');
	assert.equal(singularize('status'), 'status');
	assert.equal(singularize('analysis'), 'analysis');
	assert.equal(singularize('class'), 'class');
	assert.equal(singularize('bus'), 'bus');
	assert.equal(singularize('IDEAS'), 'IDEA');
	assert.equal(singularize('STORIES'), 'STORY');
});

test('tagKey normalizes case, separators and plurals per nested segment', () => {
	assert.equal(tagKey('To-Do', DEFAULT_GROUP_OPTIONS), 'todo');
	assert.equal(tagKey('to_do', DEFAULT_GROUP_OPTIONS), 'todo');
	assert.equal(tagKey('Projects/Ideas', DEFAULT_GROUP_OPTIONS), 'project/idea');
	assert.equal(tagKey('Ideas', { ...DEFAULT_GROUP_OPTIONS, caseVariants: false, pluralVariants: false }), 'Ideas');
});

test('editDistance and similarity', () => {
	assert.equal(editDistance('kitten', 'sitting'), THREE_EDITS);
	assert.equal(editDistance('', 'abc'), THREE_EDITS);
	assert.equal(editDistance('abc', ''), THREE_EDITS);
	assert.equal(editDistance('same', 'same'), 0);
	assert.equal(similarity('', ''), 1);
	assert.equal(similarity('recipe', 'recipe'), 1);
});

test('fuzzyMatch catches typos but not short words, number changes or different depth', () => {
	assert.equal(fuzzyMatch('meeting', 'meetng', DEFAULT_GROUP_OPTIONS.threshold), false); // 0.857, below default
	assert.equal(fuzzyMatch('javascript', 'javascrip', DEFAULT_GROUP_OPTIONS.threshold), true);
	assert.equal(fuzzyMatch('cat', 'car', LOOSE), false);
	assert.equal(fuzzyMatch('review2024', 'review2025', LOOSE), false);
	assert.equal(fuzzyMatch('work/meeting', 'workmeeting', LOOSE), false);
	assert.equal(fuzzyMatch('planning', 'planting', DEFAULT_GROUP_OPTIONS.threshold), false);
});

test('pickCanonical prefers most used, then lowercase, then shorter', () => {
	assert.equal(pickCanonical(stats({ ideas: FEW, idea: MANY })), 'idea');
	assert.equal(pickCanonical(stats({ Idea: SOME, idea: SOME })), 'idea');
	assert.equal(pickCanonical(stats({ ideas: SOME, idea: SOME })), 'idea');
});

test('groupTags groups the classic duplicates and leaves distinct tags alone', () => {
	const groups = groupNames({ idea: MANY, ideas: SOME, Idea: 1, 'to-do': MORE, todo: MANY, to_do: 1, recipe: MORE, python: MANY, books: FEW });
	// Largest group first: the to-do variants have more notes in total than the idea variants.
	assert.deepEqual(groups, [
		['to-do', 'to_do', 'todo'],
		['Idea', 'idea', 'ideas'],
	]);
});

test('groupTags picks the most used tag as canonical and sorts members', () => {
	const [group] = groupTags(stats({ ideas: SOME, idea: MANY }), DEFAULT_GROUP_OPTIONS);
	assert.equal(group.canonical, 'idea');
	assert.deepEqual(
		group.members.map((m) => m.tag),
		['idea', 'ideas'],
	);
	assert.equal(group.source, 'rules');
});

test('groupTags handles nested tag variants', () => {
	assert.deepEqual(groupNames({ 'Project/Idea': 1, 'project/ideas': MORE, 'project/notes': FEW }), [['Project/Idea', 'project/ideas']]);
});

test('groupTags respects turned-off rules', () => {
	const off = { ...DEFAULT_GROUP_OPTIONS, caseVariants: false, pluralVariants: false, separatorVariants: false, fuzzy: false };
	assert.deepEqual(groupNames({ idea: 1, ideas: 1, Idea: 1, 'to-do': 1, todo: 1 }, off), []);
});

test('groupTags fuzzy-matches typos', () => {
	assert.deepEqual(groupNames({ javascript: MANY, javascrip: 1 }), [['javascrip', 'javascript']]);
	assert.deepEqual(groupNames({ javascript: MANY, javascrip: 1 }, { ...DEFAULT_GROUP_OPTIONS, fuzzy: false }), []);
});

test('groupTags adds AI groups, ignores unknown tags and labels the source', () => {
	const groups = groupTags(stats({ js: FEW, javascript: MANY, todo: MORE, tasks: 1, idea: FEW, ideas: 1 }), DEFAULT_GROUP_OPTIONS, [
		['#js', 'javascript', 'ghost'],
		['tasks', 'todo'],
		['idea', 'ideas'],
		['nothing'],
	]);
	const bySource = Object.fromEntries(groups.map((g) => [g.canonical, g.source]));
	assert.deepEqual(bySource, { javascript: 'ai', todo: 'ai', idea: 'both' });
});

test('groupTags joins rule groups that an AI group bridges', () => {
	assert.deepEqual(groupNames({ todo: SOME, 'to-do': 1, tasks: FEW, task: 1 }, DEFAULT_GROUP_OPTIONS, [['todo', 'tasks']]), [
		['task', 'tasks', 'to-do', 'todo'],
	]);
});

test('buildRenames maps every non-canonical member', () => {
	const renames = buildRenames([{ canonical: 'idea', members: stats({ idea: SOME, ideas: 1, Idea: 1 }) }]);
	assert.deepEqual([...renames.entries()].sort(), [
		['Idea', 'idea'],
		['ideas', 'idea'],
	]);
});

test('planInlineEdits and applyEdits rename inline tags in place', () => {
	const text = 'Draft #ideas and #todo, see #Idea.';
	const tags = ['#ideas', '#todo', '#Idea'].map((tag) => ({ tag, start: text.indexOf(tag), end: text.indexOf(tag) + tag.length }));
	const edits = planInlineEdits(tags, new Map([
		['ideas', 'idea'],
		['Idea', 'idea'],
	]));
	assert.equal(edits.length, FEW);
	assert.deepEqual(applyEdits(text, edits), { text: 'Draft #idea and #todo, see #idea.', applied: FEW, lastStart: text.indexOf('#ideas') });
});

test('applyEdits skips edits whose text changed since the scan', () => {
	const result = applyEdits('Now #thoughts here', [{ start: MORE, end: MANY, expected: '#ideas', replacement: '#idea' }]);
	assert.equal(result.applied, 0);
	assert.equal(result.text, 'Now #thoughts here');
});

test('renameTagList renames lists and drops duplicates the merge creates', () => {
	const renames = new Map([
		['ideas', 'idea'],
		['To-Do', 'todo'],
	]);
	assert.deepEqual(renameTagList(['ideas', 'idea', 'books'], renames), ['idea', 'books']);
	assert.deepEqual(renameTagList(['#ideas', 'To-Do'], renames), ['#idea', 'todo']);
	assert.deepEqual(renameTagList(['books', SOME], renames), null);
	assert.equal(renameTagList(['books'], renames), null);
});

test('renameTagList keeps string values as strings', () => {
	const renames = new Map([['ideas', 'idea']]);
	assert.equal(renameTagList('ideas, books', renames), 'idea, books');
	assert.equal(renameTagList('ideas books', renames), 'idea books');
	assert.equal(renameTagList('books', renames), null);
	assert.equal(renameTagList(null, renames), null);
	assert.equal(renameTagList(SOME, renames), null);
});
