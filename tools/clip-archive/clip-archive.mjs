import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const pageSize = 50;
const imageLimit = 2 * 1024 * 1024;
const archiveLimit = 50 * 1024 * 1024;
const supportedImages = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);
const xiaohongshuHosts = new Set([
  "xiaohongshu.com",
  "www.xiaohongshu.com",
  "xhslink.com",
]);

function escapeHtml(text) {
  return String(text ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

function noteDetails(bookmark) {
  const link = bookmark.content;
  if (
    link.type !== "link" ||
    !xiaohongshuHosts.has(new URL(link.url).hostname)
  ) {
    return null;
  }
  const title = (bookmark.title || link.title || "")
    .replace(/\s*[-–]\s*小红书\s*$/, "")
    .trim();
  const description = (link.description || "").trim();
  // Trailing platform topics are commonly appended to the metadata preview.
  // The original URL and bookmark fields remain available outside the reader.
  const body = description.replace(/(?:\s+#\S+)+\s*$/u, "").trim();
  if (!title || !body || title === "小红书" || title === "RED") {
    return null;
  }
  return { title, body, author: link.author || "", source: link.url };
}

function readerHtml(details, cover, embeddedVideos = []) {
  const title = escapeHtml(details.title);
  const author = escapeHtml(details.author);
  const paragraphs = (details.body === details.title ? "" : details.body)
    .split(/\r?\n\s*\n/u)
    .filter(Boolean)
    .map(
      (paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`,
    )
    .join("\n");
  const players = embeddedVideos
    .map((src, index) => {
      const numbered = embeddedVideos.length > 1;
      const poster = cover && index === 0 ? ` poster="${cover}"` : "";
      const player = `<video controls playsinline preload="none"${poster} src="${src}"></video>`;
      return numbered
        ? `<figure><figcaption>第 ${index + 1} 段，共 ${embeddedVideos.length} 段</figcaption>${player}</figure>`
        : player;
    })
    .join("\n");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><meta property="og:title" content="${title}">
<meta name="description" content="${escapeHtml(details.body.slice(0, 500))}">
<meta name="karakeep-archive-addon" content="2">
${author ? `<meta name="author" content="${author}">` : ""}
<style>
body { margin: 0; color: #222; background: #fff; font: 17px/1.75 system-ui, sans-serif; }
article { max-width: 42rem; padding: 1rem; margin: 0 auto; overflow-wrap: anywhere; }
h1 { font-size: 1.5rem; line-height: 1.3; margin: 0 0 .75rem; }
img { display: block; width: auto; max-width: 100%; max-height: 30rem; height: auto; }
video { display: block; width: 100%; max-height: 72vh; background: #000; }
figure { margin: 1rem 0; }
@media (prefers-color-scheme: dark) { body { color: #eee; background: #121212; } }
</style></head><body><article>
<h1>${title}</h1>
${author ? `<p class="byline">${author}</p>` : ""}
${paragraphs}
${players || (cover ? `<img src="${cover}" alt="">` : "")}
</article></body></html>`;
}

function apiClient(server, key) {
  const base = new URL(server);
  if (
    !["https:", "http:"].includes(base.protocol) ||
    base.username ||
    base.password
  ) {
    throw Error("KARAKEEP_URL must be an HTTP(S) URL without credentials");
  }
  return async function request(path, init = {}) {
    const url = new URL(
      `api/v1/${path}`,
      base.href.endsWith("/") ? base : base.href + "/",
    );
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) {
      throw Error(
        `${init.method ?? "GET"} ${path.split("?")[0]} returned HTTP ${response.status}`,
      );
    }
    return response;
  };
}

async function listBookmarks(api) {
  const items = [];
  const seen = new Set();
  let cursor;
  do {
    const params = new URLSearchParams({ limit: String(pageSize) });
    if (cursor) params.set("cursor", cursor);
    const response = await (await api(`bookmarks?${params}`)).json();
    items.push(...response.bookmarks);
    cursor = response.nextCursor;
    if (cursor && seen.has(cursor))
      throw Error("Bookmark pagination repeated a cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

async function localCover(api, id) {
  if (!id) return null;
  const response = await api(`assets/${encodeURIComponent(id)}`);
  const type = (response.headers.get("content-type") ?? "").split(";")[0];
  const size = Number(response.headers.get("content-length") ?? 0);
  if (!supportedImages.has(type) || size > imageLimit || !response.body) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > imageLimit) return null;
    chunks.push(Buffer.from(chunk));
  }
  return `data:${type};base64,${Buffer.concat(chunks).toString("base64")}`;
}

async function getBookmark(api, id) {
  return (await api(`bookmarks/${encodeURIComponent(id)}`)).json();
}

async function updateDescription(api, bookmark, description) {
  if (bookmark.content.description === description) return;
  await api(`bookmarks/${encodeURIComponent(bookmark.id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ description }),
  });
}

async function importPage(api, bookmark, source, html, mode) {
  if (Buffer.byteLength(html) > archiveLimit)
    throw Error("Saved page exceeds the 50 MiB archive limit");
  const form = new FormData();
  form.set("url", source);
  form.set(
    "file",
    new Blob([html], { type: "text/html" }),
    "clean-reader.html",
  );
  const saved = await (
    await api(`bookmarks/singlefile?ifexists=${mode}`, {
      method: "POST",
      body: form,
    })
  ).json();
  if (saved.id !== bookmark.id)
    throw Error("Import did not update the expected bookmark");
}

async function waitForReader(api, id) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const result = await getBookmark(api, id);
    if (result.content.crawlStatus === "success") return;
    if (result.content.crawlStatus === "failure")
      throw Error("KaraKeep could not prepare the reader view");
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  throw Error(
    "Reader is still pending. The lightweight saved page is available",
  );
}

async function saveNote(api, bookmark, details, options) {
  const imageId =
    bookmark.content.imageAssetId ??
    bookmark.assets?.find((asset) => asset.assetType === "bannerImage")?.id;
  const cover = options.poster
    ? await readPoster(options.poster)
    : await localCover(api, imageId);
  const html = readerHtml(details, cover);
  const videos = [];
  for (const file of options.embeddedVideos ?? []) {
    videos.push(
      `data:video/mp4;base64,${(await readMp4(file)).toString("base64")}`,
    );
  }
  const embedded = videos.length ? readerHtml(details, cover, videos) : null;
  if (embedded && Buffer.byteLength(embedded) > archiveLimit) {
    throw Error("The inline MP4 would exceed the 50 MiB saved-page limit");
  }
  const existing = bookmark.content.precrawledArchiveAssetId;
  let original = "";
  if (existing) {
    const archive = await api(`assets/${encodeURIComponent(existing)}`);
    original = await archive.text();
    if (original === (embedded ?? html)) {
      await updateDescription(api, bookmark, details.body.slice(0, 500));
      return "unchanged";
    }
    const ownsPage = /<meta name="karakeep-archive-addon" content="[12]">/.test(
      original,
    );
    const legacyPage =
      xiaohongshuHosts.has(new URL(details.source).hostname) &&
      original.includes(
        "article { max-width: 42rem; padding: 1rem; margin: 0 auto; overflow-wrap: anywhere; }",
      );
    const singleArchive =
      bookmark.assets?.filter(
        (asset) => asset.assetType === "precrawledArchive",
      ).length === 1;
    if (!options.refresh || !singleArchive || (!ownsPage && !legacyPage)) {
      await updateDescription(api, bookmark, details.body.slice(0, 500));
      return "has-existing-archive";
    }
  }
  if (original !== html)
    await importPage(
      api,
      bookmark,
      details.source,
      html,
      existing ? "overwrite-recrawl" : "append-recrawl",
    );
  if (embedded) {
    // Give the reader a lightweight document before swapping in inline media.
    await waitForReader(api, bookmark.id);
    await importPage(api, bookmark, details.source, embedded, "overwrite");
  }
  await updateDescription(api, bookmark, details.body.slice(0, 500));
  return "saved";
}

async function readMp4(file) {
  const bytes = await readFile(file);
  if (bytes.length < 12 || bytes.toString("ascii", 4, 8) !== "ftyp") {
    throw Error("The selected file is not an MP4");
  }
  return bytes;
}

async function readPoster(file) {
  const data = await readFile(file);
  if (data.length > imageLimit || data[0] !== 0xff || data[1] !== 0xd8) {
    throw Error("Use a JPEG poster under 2 MiB");
  }
  return `data:image/jpeg;base64,${data.toString("base64")}`;
}

async function attachVideo(api, bookmark, file) {
  if (bookmark.content.videoAssetId) return "already-saved";
  const bytes = await readMp4(file);
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: "video/mp4" }), "saved-video.mp4");
  const upload = await (
    await api("assets", { method: "POST", body: form })
  ).json();
  await api(`bookmarks/${encodeURIComponent(bookmark.id)}/assets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: upload.assetId, assetType: "video" }),
  });
  const verified = await getBookmark(api, bookmark.id);
  if (verified.content.videoAssetId !== upload.assetId)
    throw Error("Video attachment could not be verified");
  return "saved";
}

async function readCapture(file) {
  const capture = JSON.parse(await readFile(file, "utf8"));
  if (
    typeof capture.title !== "string" ||
    !capture.title.trim() ||
    typeof capture.body !== "string" ||
    !capture.body.trim() ||
    typeof capture.url !== "string"
  ) {
    throw Error("Capture requires a title, body and original URL");
  }
  const url = new URL(capture.url);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw Error("Capture URL must be an HTTP(S) URL without credentials");
  }
  return {
    title: capture.title.trim(),
    body: capture.body.trim(),
    source: capture.url,
    author: capture.author,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: "boolean" },
      bookmark: { type: "string" },
      capture: { type: "string" },
      create: { type: "boolean" },
      video: { type: "string" },
      "embed-video": { type: "string", multiple: true },
      poster: { type: "string" },
      refresh: { type: "boolean" },
    },
  });
  const key = (
    process.env.KARAKEEP_API_KEY_FILE
      ? await readFile(process.env.KARAKEEP_API_KEY_FILE, "utf8")
      : (process.env.KARAKEEP_API_KEY ?? "")
  ).trim();
  const url = process.env.KARAKEEP_URL;
  if (!key || !url) throw Error("Set KARAKEEP_URL and provide an API key");
  const api = apiClient(url, key);
  const capture = values.capture ? await readCapture(values.capture) : null;
  if (values.create && (!capture || !values.apply || values.bookmark)) {
    throw Error("Use --create with --capture and --apply, without --bookmark");
  }
  if (
    (capture ||
      values.video ||
      values["embed-video"] ||
      values.poster ||
      values.refresh) &&
    !values.bookmark &&
    !values.create
  ) {
    throw Error("Select a bookmark with --bookmark");
  }
  let bookmarkId = values.bookmark;
  if (values.create) {
    const response = await api("bookmarks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "link", url: capture.source }),
    });
    bookmarkId = (await response.json()).id;
    if (!bookmarkId) throw Error("KaraKeep did not return a bookmark ID");
  }
  const items = bookmarkId
    ? [await getBookmark(api, bookmarkId)]
    : await listBookmarks(api);
  for (const bookmark of items) {
    const type = bookmark.content.type;
    if (
      capture &&
      (type !== "link" || bookmark.content.url !== capture.source)
    ) {
      throw Error("Capture source does not match the selected bookmark URL");
    }
    const details = capture ?? noteDetails(bookmark);
    const videoStatus =
      values.apply && values.video && type === "link"
        ? await attachVideo(api, bookmark, values.video)
        : undefined;
    if (!details) {
      console.log(
        JSON.stringify({
          type,
          host:
            type === "link"
              ? new URL(bookmark.content.url).hostname
              : undefined,
          status:
            type === "link"
              ? bookmark.content.precrawledArchiveAssetId
                ? "has-archive"
                : "needs-review"
              : "preserved",
          hasSavedVideo:
            type === "link" &&
            Boolean(bookmark.content.videoAssetId || videoStatus === "saved"),
          videoStatus,
        }),
      );
      continue;
    }
    const status = values.apply
      ? await saveNote(api, bookmark, details, {
          refresh: values.refresh,
          embeddedVideos: values["embed-video"],
          poster: values.poster,
        })
      : "ready";
    console.log(
      JSON.stringify({
        type,
        host: new URL(details.source).hostname,
        status,
        videoStatus,
        hasSavedVideo: Boolean(
          bookmark.content.videoAssetId || videoStatus === "saved",
        ),
      }),
    );
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
