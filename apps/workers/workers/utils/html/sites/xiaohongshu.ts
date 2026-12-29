import type { SiteAdapter } from "./types";

const TITLE_SELECTOR = "#detail-title, .note-content .title";
const DESCRIPTION_SELECTOR = "#detail-desc, .note-content .desc";
const NOTE_HOSTS = new Set(["www.xiaohongshu.com", "xiaohongshu.com"]);
const SHORT_LINK_HOSTS = new Set(["xhslink.com", "www.xhslink.com"]);
const NOTE_PATH = /^\/(?:explore|discovery\/item)\/[a-f\d]+\/?$/i;

export function isXiaohongshuShareUrl(url: URL): boolean {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.port &&
    !url.username &&
    !url.password &&
    (SHORT_LINK_HOSTS.has(url.hostname) ||
      (NOTE_HOSTS.has(url.hostname) && NOTE_PATH.test(url.pathname)))
  );
}

export function isXiaohongshuExtractorUrl(url: URL): boolean {
  // This is the canonical URL form supported by the installed extractor.
  return (
    url.protocol === "https:" &&
    url.hostname === "www.xiaohongshu.com" &&
    isXiaohongshuShareUrl(url)
  );
}

export const xiaohongshu: SiteAdapter = {
  id: "xiaohongshu",
  matches: (hostname) => NOTE_HOSTS.has(hostname),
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
    if (!NOTE_PATH.test(url.pathname)) {
      return null;
    }
    const description = document.querySelector(DESCRIPTION_SELECTOR);
    return description?.textContent?.trim() ? description.innerHTML : null;
  },
};
