import { requestUrl } from 'obsidian';
import { buildAiMessages, ChatMessage, parseAiGroups } from './ai';
import type { AiTagConsolidatorSettings } from './settings';
import type { TagStat } from './tags';

type AiConfig = Pick<AiTagConsolidatorSettings, 'apiKey' | 'baseUrl' | 'model'>;

interface ChatResponse {
	choices?: { message?: { content?: string } }[];
}

const HTTP_OK = 200;
/** Characters of an error body worth showing in a notice. */
const ERROR_PREVIEW_LENGTH = 200;

/** Local servers like Ollama usually need no key. */
export function isLocalEndpoint(baseUrl: string): boolean {
	const url = baseUrl.toLowerCase();
	return url.includes('localhost') || url.includes('127.0.0.1');
}

function endpoint(baseUrl: string): string {
	// Trailing slashes: matches "/" in "https://api.openai.com/v1/", rejects "https://api.openai.com/v1".
	// https://regex101.com/?regex=%2F%2B%24&testString=https%3A%2F%2Fapi.openai.com%2Fv1%2F
	return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

async function chat(config: AiConfig, messages: ChatMessage[], extra: Record<string, unknown>): Promise<string> {
	const wantsJsonMode = config.baseUrl.includes('openai.com');
	const response = await requestUrl({
		url: endpoint(config.baseUrl),
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
		},
		body: JSON.stringify({
			model: config.model,
			messages,
			...(wantsJsonMode ? { response_format: { type: 'json_object' } } : {}),
			...extra,
		}),
		throw: false,
	});
	if (response.status !== HTTP_OK) {
		throw new Error(`AI request failed (${response.status}): ${response.text.slice(0, ERROR_PREVIEW_LENGTH)}`);
	}
	const data = response.json as ChatResponse;
	return data.choices?.[0]?.message?.content ?? '';
}

/** Ask the AI which of the vault's most-used tags mean the same thing. */
export async function fetchAiGroups(config: AiTagConsolidatorSettings, stats: readonly TagStat[]): Promise<string[][]> {
	if (!config.apiKey && !isLocalEndpoint(config.baseUrl)) {
		throw new Error('Add an API key in the AI Tag Consolidator settings to use the AI pass.');
	}
	const top = [...stats].sort((a, b) => b.count - a.count).slice(0, config.maxTagsForAi);
	const reply = await chat(config, buildAiMessages(top.map((s) => s.tag)), { temperature: 0 });
	const groups = parseAiGroups(reply, new Set(top.map((s) => s.tag)));
	if (groups === null) throw new Error('The AI reply was not in the expected format. Try again or pick another model.');
	return groups;
}

/** A one-line result for the settings tab's test button. */
export async function testConnection(config: AiConfig): Promise<string> {
	try {
		await chat(config, [{ role: 'user', content: 'Reply with {"ok": true}' }], {});
		return 'Connection works.';
	} catch (error) {
		return `Connection failed: ${error instanceof Error ? error.message : String(error)}`;
	}
}
