// Downloads videos with yt-dlp, on this machine. Used by the video worker, and
// by the remote sandbox on behalf of video workers configured with
// SANDBOX_REMOTE_URL.

import fs from "fs";
import path from "path";
import { execa } from "execa";
import { fileTypeFromFile } from "file-type";

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

import type { VideoDownloader } from "./common";
import { getProxyAgent, resolveValidatedRedirectUrl } from "../../network";
import { bilibili } from "../utils/html/sites/bilibili";
import { isWechatArticle, isWechatChannel } from "../utils/html/sites/wechat";
import {
  isXiaohongshuExtractorUrl,
  isXiaohongshuShareUrl,
  xiaohongshu,
} from "../utils/html/sites/xiaohongshu";
import { subprocessEnv } from "../utils/subprocessEnv";
import { deleteVideoFile, findVideoFile, VIDEO_TMP_FOLDER } from "./common";
import { resolveWechatVideo } from "./wechatVideo";

function safeDownloadError(message: string): string {
  // yt-dlp can include the complete input, proxy or signed CDN URL in an
  // error. Keep the host and error text without leaking authentication data.
  return message.replace(
    /\b(?:https?|socks(?:4a?|5h?)?):\/\/[^\s"'<>]+/gi,
    (url) => URL.parse(url)?.hostname ?? "[URL]",
  );
}

function prepareYtDlpArguments(
  url: string,
  proxy: string | undefined,
  assetPath: string,
  preserveMp4: boolean,
  referer: string | undefined,
) {
  // yt-dlp performs its own HTTP requests and can follow redirects that this
  // process cannot validate. Full SSRF protection depends on an egress proxy or
  // network policy that blocks internal/private targets.
  const ytDlpArguments = [url];
  const maxSize = serverConfig.crawler.maxVideoDownloadSize;
  if (preserveMp4) {
    // Bilibili often offers separate video and audio tracks, with no declared
    // filesize. Let yt-dlp merge them and prefer browser-compatible codecs.
    ytDlpArguments.push(
      "-f",
      "bv[ext=mp4]+ba[ext=m4a]/b[ext=mp4]",
      "-S",
      maxSize > 0
        ? `size:${maxSize}M,vcodec:h264,acodec:aac`
        : "vcodec:h264,acodec:aac",
      "--merge-output-format",
      "mp4",
      "--playlist-items",
      "1",
    );
    if (maxSize > 0) {
      ytDlpArguments.push("--max-filesize", `${maxSize}M`);
    }
  } else if (maxSize > 0) {
    ytDlpArguments.push("-f", `best[filesize<${maxSize}M]`);
  }

  ytDlpArguments.push(...serverConfig.crawler.ytDlpArguments);
  ytDlpArguments.push("-o", preserveMp4 ? `${assetPath}.%(ext)s` : assetPath);
  ytDlpArguments.push("--no-playlist");
  if (proxy) {
    ytDlpArguments.push("--proxy", proxy);
  }
  if (referer) {
    ytDlpArguments.push("--referer", referer);
  }
  return ytDlpArguments;
}

export const localVideoDownloader: VideoDownloader = {
  download: async ({ jobId, url, runProxy, assetId, abortSignal }) => {
    let pageUrl: URL;
    const original = URL.parse(url);
    // A plain GET can end on a generic landing page even when yt-dlp can
    // extract the note from the earlier share URL and its query parameters.
    const preferUrl =
      original && isXiaohongshuShareUrl(original)
        ? isXiaohongshuExtractorUrl
        : undefined;
    try {
      pageUrl = await resolveValidatedRedirectUrl(
        url,
        { signal: abortSignal, preferUrl },
        runProxy,
      );
    } catch (error) {
      return {
        status: "skipped",
        reason: safeDownloadError(
          error instanceof Error ? error.message : String(error),
        ),
      };
    }

    const onWechat = isWechatArticle(pageUrl) || isWechatChannel(pageUrl);
    const preserveMp4 =
      onWechat ||
      !!bilibili.matches?.(pageUrl.hostname) ||
      !!xiaohongshu.matches?.(pageUrl.hostname);
    let downloadUrl = pageUrl;
    if (onWechat) {
      let embeddedVideo: URL | null = null;
      try {
        embeddedVideo = await resolveWechatVideo(
          pageUrl,
          runProxy,
          abortSignal,
        );
      } catch {
        abortSignal.throwIfAborted();
      }
      if (embeddedVideo) {
        try {
          downloadUrl = await resolveValidatedRedirectUrl(
            embeddedVideo.href,
            { signal: abortSignal, headers: { referer: pageUrl.origin } },
            runProxy,
          );
        } catch {
          abortSignal.throwIfAborted();
          return {
            status: "skipped",
            reason: "Embedded video URL failed validation",
          };
        }
      }
    }
    const normalizedUrl = downloadUrl.href;
    const assetPath = path.join(VIDEO_TMP_FOLDER, assetId);
    await fs.promises.mkdir(VIDEO_TMP_FOLDER, { recursive: true });

    const proxy = getProxyAgent(normalizedUrl, runProxy);
    const ytDlpArguments = prepareYtDlpArguments(
      normalizedUrl,
      proxy?.proxy.toString(),
      assetPath,
      preserveMp4,
      onWechat && downloadUrl !== pageUrl ? pageUrl.origin : undefined,
    );

    try {
      logger.info(
        `[VideoCrawler][${jobId}] Attempting to download a video from ${downloadUrl.hostname}`,
      );
      await execa("yt-dlp", ytDlpArguments, {
        cancelSignal: abortSignal,
        // The proxy, if any, is passed in the arguments.
        ...subprocessEnv(),
      });
    } catch (e) {
      const err = e as Error;
      await deleteVideoFile(jobId, assetId);
      if (
        err.message.includes("ERROR: Unsupported URL:") ||
        err.message.includes("No media found")
      ) {
        return {
          status: "skipped",
          reason: `${downloadUrl.hostname} did not supply supported media`,
        };
      }
      return {
        status: "failed",
        reason: safeDownloadError(
          "stderr" in err && err.stderr ? String(err.stderr) : err.message,
        ),
      };
    }

    const downloadPath = preserveMp4
      ? `${assetPath}.mp4`
      : await findVideoFile(assetId);
    if (!downloadPath) {
      return { status: "skipped", reason: "yt-dlp didn't download anything" };
    }
    if (preserveMp4) {
      const stats = await fs.promises.stat(downloadPath).catch(() => null);
      if (!stats?.isFile()) {
        await deleteVideoFile(jobId, assetId);
        return {
          status: "skipped",
          reason: "yt-dlp didn't produce an MP4 file",
        };
      }
      const maxSize = serverConfig.crawler.maxVideoDownloadSize;
      if (maxSize > 0 && stats.size > maxSize * 1024 * 1024) {
        await deleteVideoFile(jobId, assetId);
        return {
          status: "skipped",
          reason: "Video exceeds the configured size limit",
        };
      }
      const type = await fileTypeFromFile(downloadPath).catch(() => undefined);
      if (type?.mime !== "video/mp4") {
        await deleteVideoFile(jobId, assetId);
        return {
          status: "failed",
          reason: "The download did not produce an MP4 video",
        };
      }
    }
    logger.info(
      `[VideoCrawler][${jobId}] Finished downloading video from ${downloadUrl.hostname}`,
    );
    return { status: "downloaded", path: downloadPath };
  },
};
