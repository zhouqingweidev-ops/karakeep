import { Readable } from "node:stream";
import { load } from "cheerio";

import type { RunProxyConfig } from "../../network";
import { fetchWithProxy } from "../../network";
import { isWechatArticle, isWechatChannel } from "../utils/html/sites/wechat";

const DIRECT_MEDIA_HOSTS = new Set([
  "mpvideo.qpic.cn",
  "finder.video.qq.com",
  "finder.video.qpic.cn",
]);

/** Accept the main player, not arbitrary links pasted in the article. */
export function findWechatVideo(html: string, pageUrl: URL): URL | null {
  const isArticle = isWechatArticle(pageUrl);
  if (!isArticle && !isWechatChannel(pageUrl)) {
    return null;
  }
  const $ = load(html);
  const selectors = isArticle
    ? "#js_content video, #js_content video source, #js_content mpvideo, #js_content iframe"
    : 'video, video source, meta[property="og:video:secure_url"], meta[property="og:video"]';
  for (const element of $(selectors)) {
    const rawUrl =
      $(element).attr("data-src") ||
      $(element).attr("src") ||
      $(element).attr("content");
    const candidate = rawUrl && URL.parse(rawUrl, pageUrl);
    if (
      !candidate ||
      candidate.protocol !== "https:" ||
      candidate.port ||
      candidate.username ||
      candidate.password
    ) {
      continue;
    }
    if (DIRECT_MEDIA_HOSTS.has(candidate.hostname)) {
      return candidate;
    }
    if (
      candidate.hostname === "v.qq.com" &&
      candidate.pathname.startsWith("/txp/iframe/player")
    ) {
      const id = candidate.searchParams.get("vid");
      if (id && /^[a-z\d]{11}$/i.test(id)) {
        return new URL(`https://v.qq.com/x/page/${id}.html`);
      }
    }
    if (
      candidate.hostname === "v.qq.com" &&
      /^\/x\/(?:page|cover\/\w+)\/\w+\.html$/.test(candidate.pathname)
    ) {
      return candidate;
    }
  }
  return null;
}

export async function resolveWechatVideo(
  pageUrl: URL,
  runProxy: RunProxyConfig,
  signal: AbortSignal,
): Promise<URL | null> {
  // These pages can contain signed URLs supplied to their public player. Read
  // the page without cookies and use the same DNS and redirect validation as
  // the crawler. The ordinary yt-dlp extractor remains a fallback.
  const response = await fetchWithProxy(
    pageUrl.href,
    {
      size: 4 * 1024 * 1024,
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
    },
    runProxy,
  );
  const finalUrl = URL.parse(response.url);
  if (
    !response.ok ||
    !finalUrl ||
    (!isWechatArticle(finalUrl) && !isWechatChannel(finalUrl))
  ) {
    if (response.body instanceof Readable) {
      response.body.destroy();
    }
    return null;
  }
  return findWechatVideo(await response.text(), finalUrl);
}
