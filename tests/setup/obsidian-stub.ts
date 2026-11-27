/** The few runtime exports of the obsidian package that vault.ts uses, for tests in Node. */

export class TFile {
	extension = 'md';
	constructor(public path: string) {}
}

export function normalizePath(path: string): string {
	// Repeated or trailing slashes: matches "//" in "a//b" and "/" at the end of "a/", rejects "a/b".
	// https://regex101.com/?regex=%2F%2B&testString=a%2F%2Fb%20a%2F
	return path.replace(/\/+/g, '/').replace(/\/$/, '');
}

export function parseFrontMatterTags(frontmatter: Record<string, unknown> | undefined): string[] | null {
	const value = frontmatter?.tags;
	if (!Array.isArray(value)) return null;
	return value.map((t) => '#' + String(t).replace(/^#/, ''));
}
