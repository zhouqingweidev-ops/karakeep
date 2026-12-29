import type { SiteAdapter } from "./types";

const DESCRIPTION_SELECTOR =
  "#v_desc .desc-info-text, .video-desc-container .basic-desc-info";

export const bilibili: SiteAdapter = {
  id: "bilibili",
  matches: (hostname) =>
    hostname === "www.bilibili.com" || hostname === "bilibili.com",
  metadata: async () => {
    const { attr, text } = await import("../extractMetadata");
    return {
      title: [text("h1.video-title"), attr("h1.video-title", "title")],
      description: [text(DESCRIPTION_SELECTOR)],
    };
  },
  extractContent: (document, url) => {
    if (!url.pathname.startsWith("/video/")) {
      return null;
    }
    const description = document.querySelector(DESCRIPTION_SELECTOR);
    return description?.textContent?.trim() ? description.innerHTML : null;
  },
};
