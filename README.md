# n8n-nodes-reelsdk

Turn a topic into a finished, captioned short video in one n8n step.

[ReelSDK](https://reelsdk.com?utm_source=n8n&utm_medium=integration) makes vertical videos for TikTok, Reels and YouTube Shorts: AI images, a natural voiceover, music and word-by-word captions, rendered in the cloud. This package brings all of it to n8n, so a row in a sheet, a new blog post or an RSS item becomes a ready-to-post video without anyone touching an editor.

- **Short**: a topic or your own script in, a finished vertical MP4 out
- **Slideshow**: photos plus a voiceover and music, with transitions and captions
- **Caption**: word-level captions burned into any video, plus SRT and VTT files
- **FFmpeg**: any ffmpeg command, run in the cloud on your files
- **ReelSDK Trigger**: start a workflow the moment a video is ready

[Installation](#installation) | [Credentials](#credentials) | [Operations](#operations) | [Trigger](#trigger) | [Examples](#example-workflows) | [Compatibility](#compatibility) | [Resources](#resources)

## Installation

**Self-hosted n8n:** go to **Settings > Community Nodes > Install**, enter `n8n-nodes-reelsdk` and install. See the n8n guide on [installing community nodes](https://docs.n8n.io/integrations/community-nodes/installation/) for details.

**n8n Cloud:** search for ReelSDK in the nodes panel once the node is verified.

## Credentials

1. Create a free account at [reelsdk.com](https://reelsdk.com?utm_source=n8n&utm_medium=integration). New accounts start with free credit.
2. Open [Dashboard > API keys](https://reelsdk.com/dashboard/keys?utm_source=n8n&utm_medium=integration) and create a key. It starts with `rsdk_live_`.
3. In n8n, add a **ReelSDK API** credential and paste the key. n8n checks it right away.

The credential also works in n8n's **HTTP Request** node: pick **Predefined Credential Type > ReelSDK API** to call any endpoint of the [ReelSDK API](https://reelsdk.com/docs?utm_source=n8n&utm_medium=integration) directly.

## Operations

| Resource  | Operation | What it does                                                           |
| --------- | --------- | ---------------------------------------------------------------------- |
| Short     | Create    | Makes a short video from a topic or a script                           |
| Slideshow | Create    | Turns images into a video with voiceover, music, motion and captions   |
| Caption   | Add       | Adds word-level captions to a video and returns SRT, VTT and ASS files |
| FFmpeg    | Run       | Runs an ffmpeg command in the cloud                                    |
| Job       | Get       | Gets a job, optionally waiting until it's done                         |
| Job       | Get Many  | Lists your jobs, newest first, with filters                            |
| File      | Upload    | Uploads a file from an earlier node and returns a link ReelSDK can use |
| File      | Download  | Downloads a video or other output into the item as binary data         |
| Account   | Get       | Shows your balance and the key in use                                  |

### Short: Create

Pick **Topic** and describe the video ("Why octopuses have three hearts"), or pick **Script** and paste the narration you want read word for word. Choose a **Format** to start from a proven recipe: Scary Story, Trivia Quiz, Motivation, Did You Know, History Story, Myth, True Crime, Bible Story or Bedtime Story.

Under **Additional Fields** you can set the duration (15 to 90 seconds), aspect ratio (9:16, 1:1 or 16:9), image style (cinematic, photoreal, anime, 3D cartoon, watercolor, comic, dark documentary, oil painting), language (English, Spanish, French, Japanese, Chinese, Korean), one of 50 voices, the music mood, and the caption look: preset, font, position, words at once, colors and size.

The output has `video_url`, `poster_url`, a `title` and a ready-to-post `post_caption`.

### Slideshow: Create

Give it image links, one per line, or the images attached to the item by an earlier node (Google Drive, HTTP Request, a form upload). Add a voiceover as text (an AI voice reads it) or as your own audio, background music, transitions, a slow zoom and pan, and captions of the voiceover. Size presets cover 9:16, 16:9, 1:1, 4:5, 3:4 and 4:3, or set your own. Turn on **Combine Items** to make one slideshow out of the images of all incoming items.

### Caption: Add

Takes a video link or a video file from an earlier node and burns in word-by-word captions in the style you choose. You also get `srt_url`, `vtt_url`, `ass_url` and a word-level transcript. Add **Spelling Hints** for names and brand words, or pass your own **Word Timings** to skip transcription.

### FFmpeg: Run

Paste an ffmpeg command, with or without the leading `ffmpeg`, and name the input files it uses. Each input comes from a link or from a binary field of the item. Output files come back as links in `file_urls`, and `video_url` points to the first video among them. No servers to run, no ffmpeg builds to maintain.

### Job: Get and Get Many

Every render is a job. **Get** looks one up by ID, by link or from a list, and can wait until it finishes. **Get Many** lists jobs with filters for status, type and whether they came from this API key or the whole account, including videos made on reelsdk.com.

### File: Upload and Download

**Upload** sends a binary file to ReelSDK and returns a link you can use as an input anywhere, for example in an FFmpeg step. Files over 100 MB upload in parts automatically. **Download** fetches any output link into the item as binary data, ready for Google Drive, S3, YouTube or a social media node.

### Account: Get

Returns your balance, what's available to spend and the API key in use. Handy to check credit before a big batch.

## How rendering works

**Wait for Completion** (on by default) keeps the step running until the video is done, then returns the finished job. **Max Wait**, under Options, sets how long to wait (15 minutes by default). If a job takes longer, the step returns the running job with a note, and the job keeps going: pick it up later with **Job > Get**. Turn waiting off to get the queued job back right away, for example to start many videos at once and collect them later with the trigger.

**Unique ID**, under Options, protects you from paying twice. Map your row, record or file ID into it: running the same ID again within 24 hours returns the first video instead of making and charging a second one. Even without a Unique ID, n8n's own retries of a step never start a second video.

**Download Outputs** puts the video and the other files you pick on the item as binary data, so the next node can upload them anywhere.

**Output** is **Simplified** by default: the links, title and cost, nothing else. Pick **Raw** for the full job or **Selected Fields** for just what you need.

**Errors** come straight from ReelSDK in plain words. When your balance runs out, the error includes a one-click top-up link. Rate limits are retried automatically. Failed jobs are free, and with **On Error > Continue** a failed item doesn't stop the rest of the batch.

### Use ReelSDK as an AI Agent tool

The ReelSDK node works as a tool for n8n's AI Agent. Connect it to the agent's tool input and let the model fill in the fields: "make a 30 second scary story short about the lighthouse keeper" becomes a finished video. On self-hosted n8n, community nodes need `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` to be used as tools.

## Trigger

**ReelSDK Trigger** starts a workflow when a job finishes.

- **Trigger On**: Video Finished, Video Failed, or both
- **Job Types**: shorts, slideshows, captions, FFmpeg, or all of them
- **Jobs From**: the whole account, including videos made on reelsdk.com, or only the API key of this credential

Activating the workflow registers a webhook with ReelSDK, and deactivating it removes the webhook again. Every delivery is signed and checked before the workflow starts, and a delivery that arrives twice only runs once.

ReelSDK needs to reach your n8n, so n8n must run on a public https address. n8n Cloud works out of the box. Self-hosted n8n needs `WEBHOOK_URL` set to its public address.

## Example workflows

**Sheet to shorts.** Google Sheets Trigger (row added) > ReelSDK **Short: Create** with the topic column as **Topic** and the row number as **Unique ID**, Download Outputs on > YouTube (upload video) > Google Sheets (write `video_url` back to the row).

**Captions for every upload.** Google Drive Trigger (file created in a folder) > Google Drive (download) > ReelSDK **Caption: Add** from the binary file > Google Drive (upload the captioned video).

**Batch and collect.** Schedule Trigger > your data > ReelSDK **Short: Create** with Wait for Completion off. A second workflow with **ReelSDK Trigger** (Video Finished) posts each video the moment it's ready.

The [examples](examples) folder has workflows you can import into n8n.

## Compatibility

- n8n 1.85 or newer, including n8n 2.x
- Tested with n8n 2.50
- No runtime dependencies

## Resources

- [ReelSDK for n8n](https://reelsdk.com/integrations/n8n?utm_source=n8n&utm_medium=integration)
- [ReelSDK API docs](https://reelsdk.com/docs?utm_source=n8n&utm_medium=integration): [shorts](https://reelsdk.com/docs/shorts?utm_source=n8n&utm_medium=integration), [slideshows](https://reelsdk.com/docs/slideshow?utm_source=n8n&utm_medium=integration), [captions](https://reelsdk.com/docs/captions?utm_source=n8n&utm_medium=integration), [ffmpeg](https://reelsdk.com/docs/ffmpeg?utm_source=n8n&utm_medium=integration), [jobs](https://reelsdk.com/docs/jobs?utm_source=n8n&utm_medium=integration), [webhooks](https://reelsdk.com/docs/webhooks?utm_source=n8n&utm_medium=integration), [errors](https://reelsdk.com/docs/errors?utm_source=n8n&utm_medium=integration)
- [OpenAPI spec](https://api.reelsdk.com/openapi.json)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- Support: [hello@reelsdk.com](mailto:hello@reelsdk.com) or [open an issue](https://github.com/bitgate/n8n-nodes-reelsdk/issues)

## Development

```sh
npm ci
npm run build
npm test
npm run lint
npm run dev   # starts n8n with this node loaded
```

## License

[MIT](LICENSE)
