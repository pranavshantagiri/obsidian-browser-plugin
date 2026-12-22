/** What a page is asking for, in words that follow "wants to". Null means never allowed. */
export interface PermissionRequest {
	/** Who is asking, such as "https://meet.example.com". */
	origin: string;
	action: string;
}

export type PermissionPrompt = (request: PermissionRequest) => Promise<boolean>;

/** Harmless, and only available after the user clicks in the page. */
const ALWAYS_ALLOWED = new Set(["fullscreen", "pointerLock", "clipboard-sanitized-write"]);

export function describePermission(permission: string, mediaTypes: string[]): string | null {
	if (permission === "media") {
		const video = mediaTypes.includes("video");
		const audio = mediaTypes.includes("audio");
		if (video && audio) return "use your camera and microphone";
		if (video) return "use your camera";
		return audio ? "use your microphone" : "use your camera or microphone";
	}
	if (permission === "geolocation") return "know your location";
	if (permission === "clipboard-read") return "read your clipboard";
	return null;
}

export function permissionOrigin(url: string): string {
	if (/^file:/i.test(url)) return "This local page";
	try {
		const { origin } = new URL(url);
		return origin === "null" ? "This page" : origin;
	} catch {
		return "This page";
	}
}

/** Decides requests, asking once per origin and action until Obsidian closes. */
export class PermissionPolicy {
	private answers = new Map<string, Promise<boolean>>();

	constructor(private prompt: PermissionPrompt) {}

	async decide(permission: string, url: string, mediaTypes: string[]): Promise<boolean> {
		if (ALWAYS_ALLOWED.has(permission)) return true;
		const action = describePermission(permission, mediaTypes);
		if (!action) return false;
		const origin = permissionOrigin(url);
		const key = `${origin}|${action}`;
		let answer = this.answers.get(key);
		if (!answer) {
			answer = this.prompt({ origin, action }).catch(() => false);
			this.answers.set(key, answer);
		}
		return answer;
	}

	/** Forget every answer, so pages have to ask again. */
	reset(): void {
		this.answers.clear();
	}
}
