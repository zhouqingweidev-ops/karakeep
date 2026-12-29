import { Readable } from "node:stream";
import { load } from "cheerio";
import { fileTypeFromBuffer } from "file-type";

import { fetchWithProxy } from "../../../../network";

const IMAGE_HOSTS = new Set(["mmbiz.qpic.cn", "mmbiz.qlogo.cn", "wx.qlogo.cn"]);
const IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const MAX_ARTICLE_IMAGES = 16;
const MAX_IMAGE_BYTES = 1024 * 1024;

export async function preserveWechatImages(
  html: string,
  url: URL,
): Promise<string> {
  const $ = load(html, {}, false);
  const downloads = new Map<string, Promise<string | null>>();
  await Promise.all(
    $("img[src]")
      .toArray()
      .map(async (image) => {
        const src = URL.parse($(image).attr("src") ?? "", url);
        if (
          !src ||
          src.protocol !== "https:" ||
          src.port ||
          !IMAGE_HOSTS.has(src.hostname)
        ) {
          return;
        }
        let download = downloads.get(src.href);
        if (!download && downloads.size < MAX_ARTICLE_IMAGES) {
          download = fetchWithProxy(src.href, {
            size: MAX_IMAGE_BYTES,
            maxRedirects: 0,
            signal: AbortSignal.timeout(4_000),
          })
            .then(async (response) => {
              if (!response.ok) {
                if (response.body instanceof Readable) {
                  response.body.destroy();
                }
                return null;
              }
              const image = Buffer.from(await response.arrayBuffer());
              const type = await fileTypeFromBuffer(image);
              return type && IMAGE_TYPES.has(type.mime)
                ? `data:${type.mime};base64,${image.toString("base64")}`
                : null;
            })
            .catch(() => null);
          downloads.set(src.href, download);
        }
        const dataUrl = await download;
        if (dataUrl) {
          $(image).attr("src", dataUrl).removeAttr("srcset");
        }
      }),
  );
  return $.root().html() ?? html;
}
