import type { SiteAdapter } from "./types";

const TITLE_SELECTOR = "#detail-title, .note-content .title";
const DESCRIPTION_SELECTOR = "#detail-desc, .note-content .desc";

export const xiaohongshu: SiteAdapter = {
  id: "xiaohongshu",
  matches: (hostname) =>
    hostname === "www.xiaohongshu.com" || hostname === "xiaohongshu.com",
  metadata: async () => {
    const { attr, text } = await import("../extractMetadata");
    return {
      title: [text(TITLE_SELECTOR)],
      description: [text(DESCRIPTION_SELECTOR)],
      image: [
        attr(".note-slider video[poster]", "poster"),
        attr(".note-slider .swiper-slide img[src]", "src"),
      ],
    };
  },
  extractContent: (document, url) => {
    if (!/^\/(?:explore|discovery\/item)\/[a-f\d]+\/?$/i.test(url.pathname)) {
      return null;
    }
    const description = document.querySelector(DESCRIPTION_SELECTOR);
    return description?.textContent?.trim() ? description.innerHTML : null;
  },
};
