interface Turnstile {
  render(holder: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
}
declare global {
  interface Window { turnstile?: Turnstile }
}

let widget: string | null = null;
let token: string | null = null;
let waiting: ((token: string) => void)[] = [];

export function prepareTurnstile(sitekey: string, holder: HTMLElement): void {
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true;
  script.onload = () => {
    widget = window.turnstile!.render(holder, {
      sitekey,
      appearance: "interaction-only",
      callback: (value: string) => {
        token = value;
        for (const done of waiting) done(value);
        waiting = [];
      },
      "expired-callback": () => { token = null; },
    });
  };
  document.head.append(script);
}

/** Each token works once, so using one asks for the next in the background. */
export async function getToken(): Promise<string> {
  const value = token ?? await new Promise<string>((resolve, reject) => {
    waiting.push(resolve);
    setTimeout(() => reject(new Error("The bot check did not finish. Reload the page and try again.")), 20_000);
  });
  token = null;
  if (widget) window.turnstile!.reset(widget);
  return value;
}
