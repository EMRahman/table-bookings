/** Tells the website around the form how tall it is, so there is no scroll bar inside it. */
export function watchHeight(): void {
  if (window.parent === window) return;
  document.documentElement.classList.add("embedded");
  // Only a height is sent, so any allowed website may receive it.
  const send = () => window.parent.postMessage({ type: "table-bookings:height", height: Math.ceil(document.body.getBoundingClientRect().height) }, "*");
  new ResizeObserver(send).observe(document.body);
  send();
}

/** The form cannot scroll the page around it, so it asks for its Continue button to be shown. */
export function askToShow(node: HTMLElement): void {
  if (window.parent !== window) window.parent.postMessage({ type: "table-bookings:show", bottom: Math.ceil(node.getBoundingClientRect().bottom) }, "*");
}

export function tellParentToScroll(): void {
  if (window.parent !== window) window.parent.postMessage({ type: "table-bookings:top" }, "*");
}
