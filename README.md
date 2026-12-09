# AI Video Automation

Turns raw, multi-take talking-head and demo footage into a finished vertical (9:16) social ad of 30 to 120 seconds, with a hook, two benefits and a call to action, and no manual editing.

Built end to end by Basel Hassan in five days. This is a working first version, and I'm still improving it (see [Status and roadmap](#status-and-roadmap)). Client details, footage and keys are not included; `config/brief.example.json` is a fictional example.

## The main idea

The AI suggests, and code decides.

Claude watches the footage, plans the edit and measures the shots. Then a set of rules I wrote in code (the "referee") checks every choice against the brief and a house rulebook before anything is rendered. Real footage almost never passes every rule, so instead of failing the run, the referee ranks the problems (a visible defect is worse than a repeated shot, which is worse than a blurry background, which is worse than a static picture), picks the smallest one, and writes it into review notes for a person.

Everything that changes between videos lives in two config files, so a new video or a new client needs no code changes.

## How it works

1. **Read brief and rules** from `config/`.
2. **Transcribe** the audio with word-level timings (AssemblyAI), with a polling loop and a clear error if it fails.
3. **Find every camera change** with FFmpeg scene detection.
4. **First look:** Claude Sonnet reads contact sheets of the whole video (2 frames per second) and writes a shot log. Cached per video file.
5. **Group camera looks:** shots a viewer would see as the same are grouped and tagged (product, presenter, exercise, static and so on). Cached.
6. **Edit plan:** Claude Opus gets the transcript, shot log, looks and both config files, and returns a timeline as structured JSON: chosen picture and two backups per line, take choices, claims to review, and an honest requirements check.
7. **Close look:** only for pictures the plan might use. A motion-trail image per shot shows the subject's full range of movement, so crops never cut a moving subject; eye contact is checked at 6 frames per second.
8. **Referee:** the Build timeline node enforces every rule and writes `human_review_notes`.
9. **Render:** frame-exact clips at 29.97 fps, with colour, audio clean-up and the title card.
10. **Critic (built, switched off):** a second model watches the finished video and reports problems.

## Stack

| Part | Role |
|---|---|
| n8n (self-hosted) | Runs the steps in order, retries, error branch, every step's output visible |
| Node.js scripts (`scripts/`) | Disk work and API calls: `vision.js`, `looks.js`, `precise.js`, `render.js`, `review.js` |
| n8n Code nodes | The referee: plan parsing, rule enforcement, timeline building |
| FFmpeg | Scene detection, contact sheets, motion trails, cropping, rendering |
| AssemblyAI | Transcript with word timings and filler words |
| Claude API | Sonnet for looking, Opus for the edit plan, a third model as critic |

## Cost

About $0.45 per run once the footage is cached, $0.75 to $1.10 for a new video. Re-renders after a code or rule change cost nothing, because the plan and measurements are reused.

## Security

API keys live only in n8n credentials and a local `Secrets` folder read by the scripts. They never appear in the workflow file, the code or the outputs. The exported workflow carries credential names only, and no pinned test data.

## Folder layout

```
F:\video-automation\
  Input\      raw.mp4                 the raw footage for the current video
  Output\     <output_file from brief> the finished video
  Work\       working files and caches (safe to leave; see below)
  config\     brief.json              what changes per video
              editorial_rules.json    house rules, the same for every video
  scripts\    vision.js  looks.js  precise.js  render.js  review.js
  Secrets\    anthropic_key.txt       the Anthropic key, nothing else
              assemblyai_header.txt   one line: authorization: <AssemblyAI key>
```

The Secrets folder is never part of the workflow export or this repository.

---

## Setup

1. **Create the folders** above, copy `scripts` and `config` into place, and copy `config\brief.example.json` to `config\brief.json`.
2. **Add the keys** to the two files in `Secrets`.
3. **Start n8n** with these environment variables (for example in `start-n8n.cmd`):
   ```
   set NODES_EXCLUDE=[]
   set NODE_FUNCTION_ALLOW_BUILTIN=fs,path
   set N8N_RESTRICT_FILE_ACCESS_TO=F:\video-automation
   n8n start
   ```
   The first line enables the Execute Command node. Disk access is done by the scripts, not by n8n nodes.
4. **Import the workflow**: n8n, Workflows, Import from File, `workflow/video_automation.json`.
5. **Create two Header Auth credentials** in n8n (keys are never stored in the workflow file):
   - `Header Auth account` (AssemblyAI): name `authorization`, value your AssemblyAI key. Used by Start transcription, Check transcript, Get sentences.
   - `Header Auth account 3` (Anthropic): name `x-api-key`, value your Anthropic key. Used by Claude edit plan.

---

## Making a video

1. Put the footage in `Input\raw.mp4`.
2. Copy `config\brief.example.json` to `config\brief.json` and edit it: brand, voice, message, presenter, product, hero product and product parts, title lines, output file name, length limits, speed, section structure and client requirements. Leave `hints` empty for a fully automatic edit; a hint is an optional human override.
3. In n8n, click **Execute workflow**.
4. Watch the result in `Output\`, then open the **Build timeline** node and read `human_review_notes`: claims to check, product identification, and every compromise the referee made.

### Cheaper re-renders

- **Execute workflow** runs everything and makes a new plan.
- **Execute step** on **Render final video** reuses every unchanged node, including the plan. Use it after changing code in Build timeline or render settings.
- n8n does not notice changes to files on disk. After editing `brief.json` or `editorial_rules.json`, either run **Execute workflow**, or run **Execute step** on **Read brief** / **Read rules** first.

### Caches

- `Work\visual.json` (first look) and `Work\looks.json` (camera looks) are cached per video file (size and date). A new `raw.mp4` gets a fresh read automatically. Delete a cache file, or pass `fresh` to the script, to force a new read.
- Everything else in `Work\` is rewritten on every run.

### Turning the critic on

Enable **Make review grids** and **Fable reviews the video** (right-click, Activate). The review is saved to `Work\review.json`.

---

## Tuning without code

`config\editorial_rules.json`:

- `hard`: numbers the code enforces, for example `max_broll_seconds`, `max_uses_per_look`, `product_share`, `pause_max_seconds`, the `title` settings and the `severity` ladder.
- `soft`: house style in plain words, given to the AI planner and the critic.

---

## Models

| Job | Model |
| --- | --- |
| First look, camera looks, close look | `claude-sonnet-5-5` |
| Edit plan | `claude-opus-5-5` |
| Critic (switched off) | `claude-fable-5-2` |
| Transcript with word timings | AssemblyAI |

---

## Known limits

- Single Windows machine, fixed paths, one input file name (`raw.mp4`), manual trigger.
- The first look sends all contact sheets in one request: raw footage over roughly 13 minutes needs batching (roadmap).
- Source size is read from FFmpeg's log; phone footage with rotation metadata should be checked (roadmap: ffprobe).
- The clip list is passed on the command line; a guard stops the run above Windows' 8,191-character limit (roadmap: JSON file).
- "Skin smoothing" is a light whole-frame denoise, and audio clean-up reduces steady noise, not room echo.
- AI measurements (shot content, eye contact, looks) can vary between runs; the referee enforces rules on what they report and flags compromises.
- The critic reports to a person; it does not yet send fixes back to the planner.

---

## Status and roadmap

This version was built end to end in five days. It works, and every run produces a finished video and a review report. It is a first version, not a finished product, and I'm actively improving it.

Next on the list:

- **Frame-by-frame defect scan of every candidate take.** Cheap local checks on every frame (sudden changes, blur, light flicker) plus a face-landmark detector for blinks and look-aways. Each take gets a defect score, so a hidden split-second problem in the middle of a take decides which take wins. Claude then reviews only the flagged moments.
- **Full precision around every cut.** Every frame checked in the half second before and after each cut point, so no clip starts or ends on a blink or a twitch.
- **Close the loop with the critic.** The reviewer's findings go back to the planner automatically for a second pass, instead of only to a person.
- **Longer footage.** Batch the first look so raw footage of any length works.
- **Sturdier inputs.** Read video size and rotation with ffprobe, and pass the clip list as a JSON file instead of on the command line.
- **Run without me.** Trigger from a folder or a form instead of by hand, and run several videos side by side on a server.
- **Every rule earns its place.** Each new video and each critic review shows where a rule is too loose or missing, and that becomes a tighter rule in `editorial_rules.json`.

