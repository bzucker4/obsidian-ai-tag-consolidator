import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAiMessages, parseAiGroups } from '../src/ai';

const known = new Set(['js', 'javascript', 'todo', 'tasks', 'idea']);

test('buildAiMessages sends only the tag names', () => {
	const messages = buildAiMessages(['js', 'javascript']);
	assert.deepEqual(messages.map((m) => m.role), ['system', 'user']);
	assert.equal(messages[1].content, 'Tags:\njs\njavascript');
});

test('parseAiGroups reads plain and fenced JSON', () => {
	assert.deepEqual(parseAiGroups('{"groups": [["js", "javascript"]]}', known), [['js', 'javascript']]);
	assert.deepEqual(parseAiGroups('```json\n{"groups": [["#todo", "tasks"]]}\n```', known), [['todo', 'tasks']]);
	assert.deepEqual(parseAiGroups('Here you go: {"groups": [{"tags": ["js", "javascript"]}]}', known), [['js', 'javascript']]);
});

test('parseAiGroups drops unknown tags and groups left with one tag', () => {
	assert.deepEqual(parseAiGroups('{"groups": [["js", "ghost"], ["idea", "idea"], ["todo", "tasks", "made-up"]]}', known), [
		['todo', 'tasks'],
	]);
});

test('parseAiGroups returns null for replies that are not usable JSON', () => {
	assert.equal(parseAiGroups('no json here', known), null);
	assert.equal(parseAiGroups('{not valid}', known), null);
	assert.equal(parseAiGroups('{"groups": "none"}', known), null);
	assert.deepEqual(parseAiGroups('{"groups": []}', known), []);
});
