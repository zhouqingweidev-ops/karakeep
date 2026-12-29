// What the video worker shares with the two VideoDownloader implementations:
// the local one (localVideoDownloader.ts, which runs yt-dlp) and the client of
// a remote sandbox (remoteVideoDownloader.ts). A VideoDownloader does
// everything that talks to the video's website, and nothing that touches the
// database or the asset store.

import fs from "fs";
import * as os from "os";
import path from "path";

import type { RunProxyConfig } from "../../network";

import logger from "@karakeep/shared/logger";

/** Where the videos are downloaded to before they're saved as assets. */
export const VIDEO_TMP_FOLDER = path.join(os.tmpdir(), "video_downloads");

export interface VideoDownloadRequest {
  jobId: string;
  /** The bookmark's URL, before any redirects. */
  url: string;
  /** Picked once per run so that every request in the run uses the same proxy. */
  runProxy: RunProxyConfig;
  /** The downloaded file's name in VIDEO_TMP_FOLDER starts with it. */
  assetId: string;
  abortSignal: AbortSignal;
}

export type VideoDownloadResult =
  /** The video is at path. */
  | { status: "downloaded"; path: string }
  /** There's nothing to download, e.g. the URL isn't one yt-dlp supports. */
  | { status: "skipped"; reason: string }
  /** yt-dlp failed. Retrying the job isn't expected to help. */
  | { status: "failed"; reason: string };

export interface VideoDownloader {
  /**
   * Downloads the video at the URL into VIDEO_TMP_FOLDER. Throws when the job
   * should be retried (e.g. the remote sandbox is unreachable).
   */
  download(req: VideoDownloadRequest): Promise<VideoDownloadResult>;
}

/**
 * yt-dlp adds a file extension to the file name it's given, so the downloaded
 * file has to be found by its asset id.
 */
async function listVideoFiles(assetId: string): Promise<string[]> {
  let files: string[];
  try {
    files = await fs.promises.readdir(VIDEO_TMP_FOLDER);
  } catch {
    return [];
  }
  return files
    .filter((file) => file === assetId || file.startsWith(`${assetId}.`))
    .map((file) => path.join(VIDEO_TMP_FOLDER, file));
}

export async function findVideoFile(assetId: string): Promise<string | null> {
  const files = await listVideoFiles(assetId);
  return files[0] ?? null;
}

/** Deletes what's left of a download, e.g. when it failed partway through. */
export async function deleteVideoFile(
  jobId: string,
  assetId: string,
): Promise<void> {
  for (const file of await listVideoFiles(assetId)) {
    logger.info(
      `[VideoCrawler][${jobId}] Deleting leftover video asset "${file}".`,
    );
    try {
      await fs.promises.rm(file, { force: true });
    } catch {
      logger.error(
        `[VideoCrawler][${jobId}] Failed deleting leftover video asset "${file}".`,
      );
    }
  }
}
