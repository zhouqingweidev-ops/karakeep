import type { SiteAdapter } from "./types";

export function isWechatArticle(url: URL): boolean {
  return (
    url.hostname === "mp.weixin.qq.com" &&
    (url.pathname === "/s" || url.pathname.startsWith("/s/"))
  );
}

export function isWechatChannel(url: URL): boolean {
  return (
    url.hostname === "channels.weixin.qq.com" ||
    ((url.hostname === "weixin.qq.com" ||
      url.hostname === "www.weixin.qq.com") &&
      url.pathname.startsWith("/sph/"))
  );
}

export const wechat: SiteAdapter = {
  id: "wechat",
  matches: (hostname) => hostname === "mp.weixin.qq.com",
  metadata: async () => {
    const { text } = await import("../extractMetadata");
    return {
      title: [text("#activity-name")],
      author: [text("#js_name")],
    };
  },
  extractContent: (document, url) => {
    if (!isWechatArticle(url)) {
      return null;
    }
    const article = document.querySelector("#js_content")?.cloneNode(true) as
      | Element
      | undefined;
    article
      ?.querySelectorAll("iframe, video, audio, mpvideo")
      .forEach((element) => element.remove());
    return article?.innerHTML.trim() || null;
  },
  humanOnlyInterstitials: {
    // Environment verification ("the environment is abnormal, complete the
    // verification to continue").
    bodyMarkers: [
      "当前环境异常，完成验证后即可继续访问",
      "wappoc_appmsgcaptcha",
    ],
  },
};
