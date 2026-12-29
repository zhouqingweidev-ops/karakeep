import { describe, expect, test } from "vitest";

import { findWechatVideo } from "./wechatVideo";

const article = new URL("https://mp.weixin.qq.com/s/example");

describe("findWechatVideo", () => {
  test("converts an embedded Tencent player to the public extractor URL", () => {
    const html = `
      <div id="js_content">
        <iframe data-src="//v.qq.com/txp/iframe/player.html?vid=abcdefghijkl"></iframe>
        <iframe data-src="//v.qq.com/txp/iframe/player.html?vid=q326831cny0"></iframe>
      </div>`;
    expect(findWechatVideo(html, article)?.href).toBe(
      "https://v.qq.com/x/page/q326831cny0.html",
    );
  });

  test("accepts a direct public video embedded in an article", () => {
    const media = "https://finder.video.qq.com/example.mp4?token=value";
    const html = `<div id="js_content"><video src="${media}"></video></div>`;
    expect(findWechatVideo(html, article)?.href).toBe(media);
  });

  test("accepts direct media announced by a public Channels webpage", () => {
    const page = new URL("https://channels.weixin.qq.com/example");
    const media = "https://finder.video.qq.com/example.mp4?token=value";
    const html = `<meta property="og:video" content="${media}">`;
    expect(findWechatVideo(html, page)?.href).toBe(media);
  });

  test("ignores unrelated and non-platform embeds", () => {
    const html = `
      <video src="https://mpvideo.qpic.cn/not-the-article.mp4"></video>
      <div id="js_content">
        <video src="https://mpvideo.qpic.cn.evil.example/video.mp4"></video>
        <iframe src="http://127.0.0.1/video.mp4"></iframe>
      </div>`;
    expect(findWechatVideo(html, article)).toBeNull();
  });
});
