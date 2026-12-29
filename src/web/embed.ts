// The script a business pastes into its own website. It adds the booking form as an iframe,
// so neither side can break the other's styling.
(() => {
  const script = document.currentScript as HTMLScriptElement | null;
  const holder = document.getElementById("table-bookings");
  if (!script || !holder || holder.querySelector("iframe")) return;
  const origin = new URL(script.src).origin;
  const frame = document.createElement("iframe");
  frame.src = `${origin}/`;
  frame.title = "Book a table";
  frame.allow = `clipboard-write ${origin}`;
  frame.style.cssText = "display:block;width:100%;border:0;height:900px";
  window.addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    const data = event.data as { type?: string; height?: number; bottom?: number };
    if (data?.type === "table-bookings:height" && typeof data.height === "number") frame.style.height = `${Math.min(Math.max(data.height, 200), 10_000)}px`;
    if (data?.type === "table-bookings:top" && frame.getBoundingClientRect().top < 0) frame.scrollIntoView({ block: "start" });
    if (data?.type === "table-bookings:show" && typeof data.bottom === "number") {
      const below = frame.getBoundingClientRect().top + data.bottom + 12 - window.innerHeight;
      if (below > 0) window.scrollBy({ top: below, behavior: "smooth" });
    }
  });
  holder.append(frame);
})();
