import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";

const execute = promisify(execFile);
const entrypoint = fileURLToPath(
  new URL("./clip-archive.mjs", import.meta.url),
);

test("formats a note using only its captured caption and leaves the original video attached", async () => {
  const bookmark = {
    id: "note",
    content: {
      type: "link",
      url: "https://xhslink.com/a/demo",
      title: "测试标题 - 小红书",
      description: "正文 <测试> #平台话题",
      videoAssetId: "saved-video",
    },
  };
  const uploads = [];
  const patches = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer test-key");
    if (req.url === "/api/v1/bookmarks/note" && req.method === "GET") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(bookmark));
      return;
    }
    if (req.url === "/api/v1/bookmarks/note" && req.method === "PATCH") {
      for await (const chunk of req) patches.push(chunk);
      res.end("{}");
      return;
    }
    if (
      req.url === "/api/v1/bookmarks/singlefile?ifexists=append-recrawl" &&
      req.method === "POST"
    ) {
      for await (const chunk of req) uploads.push(chunk);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(bookmark));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { stdout } = await execute(
      process.execPath,
      [entrypoint, "--bookmark", "note", "--apply"],
      {
        env: {
          KARAKEEP_URL: `http://127.0.0.1:${server.address().port}`,
          KARAKEEP_API_KEY: "test-key",
        },
      },
    );
    const html = Buffer.concat(uploads).toString();
    assert.match(html, /<h1>测试标题<\/h1>/);
    assert.match(html, /正文 &lt;测试&gt;/);
    assert.doesNotMatch(html, /平台话题|扫码|营业执照/);
    assert.deepEqual(JSON.parse(Buffer.concat(patches).toString()), {
      description: "正文 <测试>",
    });
    assert.equal(JSON.parse(stdout).hasSavedVideo, true);
  } finally {
    server.close();
  }
});

test("indexes a lightweight page before replacing it with a playable copy", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "karakeep-archive-test-"));
  const video = path.join(temp, "sample.mp4");
  const nextVideo = path.join(temp, "next.mp4");
  await writeFile(video, Buffer.from("0000ftyp0000"));
  await writeFile(nextVideo, Buffer.from("1111ftyp1111"));
  const bookmark = {
    id: "note",
    content: {
      type: "link",
      url: "https://xhslink.com/a/demo",
      title: "Example",
      description: "Original post",
      crawlStatus: "success",
      videoAssetId: "original-video",
    },
  };
  const uploads = [];
  const server = createServer(async (req, res) => {
    if (req.url === "/api/v1/bookmarks/note" && req.method === "GET") {
      res.end(JSON.stringify(bookmark));
      return;
    }
    if (
      req.url.startsWith("/api/v1/bookmarks/singlefile?") &&
      req.method === "POST"
    ) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      uploads.push({ path: req.url, html: Buffer.concat(chunks).toString() });
      res.end(JSON.stringify(bookmark));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await execute(
      process.execPath,
      [
        entrypoint,
        "--bookmark",
        "note",
        "--apply",
        "--embed-video",
        video,
        "--embed-video",
        nextVideo,
      ],
      {
        env: {
          KARAKEEP_URL: `http://127.0.0.1:${server.address().port}`,
          KARAKEEP_API_KEY: "test-key",
        },
      },
    );
    assert.equal(uploads.length, 2);
    assert.match(uploads[0].path, /append-recrawl$/);
    assert.doesNotMatch(uploads[0].html, /data:video/);
    assert.match(uploads[1].path, /overwrite$/);
    assert.match(uploads[1].html, /<video controls playsinline/);
    assert.match(uploads[1].html, /data:video\/mp4;base64,MDAwMGZ0eXAwMDAw/);
    assert.match(uploads[1].html, /第 1 段，共 2 段[\s\S]+第 2 段，共 2 段/);
  } finally {
    server.close();
    await rm(temp, { recursive: true, force: true });
  }
});
