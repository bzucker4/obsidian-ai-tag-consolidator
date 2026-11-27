import { stripHash } from './tags';

/** Prompt building and response parsing for the optional AI pass. Pure, so it can be tested in Node. */

export interface ChatMessage {
	role: 'system' | 'user';
	content: string;
}

export function buildAiMessages(tags: readonly string[]): ChatMessage[] {
	return [
		{
			role: 'system',
			content:
				'You clean up tags in a personal note-taking vault. Group tags that mean the same thing and should be merged: ' +
				'synonyms (#todo and #tasks), abbreviations (#js and #javascript), spelling variants and translations. ' +
				'Do not group tags that are merely related (#python and #programming), and leave nested tags (a/b) with their parent alone. ' +
				'Use only tags from the list, exactly as written. ' +
				'Reply with JSON only: {"groups": [["tag-a", "tag-b"], ...]}. Reply {"groups": []} if nothing should merge.',
		},
		{ role: 'user', content: 'Tags:\n' + tags.join('\n') },
	];
}

/** Read the groups out of the model's reply, keeping only tags that exist. Returns null when the reply isn't valid JSON. */
export function parseAiGroups(reply: string, knownTags: ReadonlySet<string>): string[][] | null {
	// Markdown code fences: matches "```json" and "```", rejects "json".
	// https://regex101.com/?regex=%60%60%60(%3F%3Ajson)%3F&testString=%60%60%60json%20%60%60%60%20json
	const cleaned = reply.replace(/```(?:json)?/g, '').trim();
	const start = cleaned.indexOf('{');
	const end = cleaned.lastIndexOf('}');
	if (start === -1 || end <= start) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(cleaned.slice(start, end + 1));
	} catch {
		return null;
	}
	const groups = (parsed as { groups?: unknown }).groups;
	if (!Array.isArray(groups)) return null;
	return groups
		.map((group: unknown) => {
			const list: unknown = Array.isArray(group) ? group : (group as { tags?: unknown } | null)?.tags;
			if (!Array.isArray(list)) return [];
			const tags = list
				.filter((t): t is string => typeof t === 'string')
				.map((t) => stripHash(t))
				.filter((t) => knownTags.has(t));
			return [...new Set(tags)];
		})
		.filter((g) => g.length > 1);
}
