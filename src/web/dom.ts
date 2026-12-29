type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Creates an element. Text is always set as text, so names and notes can never run as HTML. */
export function el(tag: string, props: Props = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value as EventListener);
    else if (key === "value") (node as HTMLInputElement).value = String(value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children.filter((c): c is Node | string => !!c || c === ""));
  return node;
}

export const $ = (id: string) => document.getElementById(id)!;

/** Replaces a section's contents and puts keyboard focus back where it was. */
export function fill(section: HTMLElement, ...children: Child[]): void {
  const active = document.activeElement;
  const key = active && section.contains(active) ? (active.getAttribute("data-key") ?? active.getAttribute("data-table")) : null;
  section.replaceChildren(...children.filter((c): c is Node | string => !!c));
  if (key) section.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"], [data-table="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function api<T>(path: string, options: { body?: unknown; secret?: string } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.body === undefined ? "GET" : "POST",
      headers: {
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(options.secret ? { Authorization: `Bearer ${options.secret}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError("offline", "We could not connect. Check your internet and try again.");
  }
  const data = await response.json().catch(() => null) as { error?: { code: string; message: string } } | null;
  if (!response.ok) throw new ApiError(data?.error?.code ?? "broken", data?.error?.message ?? "Something went wrong. Please try again.");
  return data as T;
}

/** Turns buttons off while something is being saved, and shows any problem next to them. */
export async function busy(button: HTMLButtonElement, problem: HTMLElement | null, work: () => Promise<void>): Promise<void> {
  if (button.disabled) return;
  button.disabled = true;
  if (problem) problem.textContent = "";
  try {
    await work();
  } catch (error) {
    if (problem) problem.textContent = (error as Error).message;
    else throw error;
  } finally {
    button.disabled = false;
  }
}
