# KaraKeep archive add-on

This command uses KaraKeep's public bookmark, SingleFile and asset APIs. It
runs independently of the KaraKeep server and needs no forked server image.
The API key needs read and write access to bookmarks and assets. Use the URL
for the server and account that the mobile app already uses.

The add-on lists the library without writing by default. For a Xiaohongshu
link it can format the saved title and caption as a short article. It leaves
out the source page's navigation and trailing platform topics. If a local
cover is available, the archive includes it. Existing archived pages and
video files are preserved.

```sh
node clip-archive.mjs
node clip-archive.mjs --bookmark BOOKMARK_ID --apply
```

Set `KARAKEEP_URL` and `KARAKEEP_API_KEY_FILE` before running. The second
variable points to a file containing the key. `KARAKEEP_API_KEY` also works
when a secret injector supplies it.

## Import a capture from another tool

Supply a JSON file with the original link, title, clean text and optional
author. For a short post, the title and body can be the same. The add-on
escapes all text before assembling HTML.

```json
{
  "url": "https://example.org/my-post",
  "title": "A public post",
  "body": "The author's original text.",
  "author": "Author"
}
```

```sh
node clip-archive.mjs --apply --bookmark BOOKMARK_ID --capture capture.json
node clip-archive.mjs --apply --create --capture capture.json --video video.mp4
```

Use `--create` to turn a previously saved share link into a link bookmark
while keeping its original text note. Supply an MP4 you are authorized to
save if the source provides one. The video appears under **Video** and the
archive under **Saved page** or **Archive**, depending on the client. For an
already captured file, the importer preserves the original video.

To keep a full article with its original images and structure, use the
browser's SingleFile capture and KaraKeep's built-in [SingleFile import](../../docs/docs/05-integrations/05-singlefile.md).
A site that requires login or only exposes a preview may need a browser
capture or an authorized local video file. An HTTP 200 login screen does
not count as a saved post.

## Play the video in Saved page on older mobile clients

Clients without a separate video view can play a compact MP4 embedded in
the saved page. Use the normal H.264/AAC MP4 format for that copy. The
standalone video attachment is kept.

```sh
node clip-archive.mjs --apply --refresh --bookmark BOOKMARK_ID \
  --capture capture.json --poster poster.jpg --embed-video mobile.mp4
```

The add-on first sends the title, caption and poster for KaraKeep to index.
After that finishes, it stores the playable page without asking the worker
to parse the inline video. For a long video, repeat `--embed-video` with its parts in order. Each part
has its own player. The saved page must fit the server's asset limit.
The add-on limits an inline page to 50 MiB. A user-supplied archive is kept
when refreshing an existing bookmark.
