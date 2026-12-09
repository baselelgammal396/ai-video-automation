// render.js - renders the edit: each clip is cut fast and separately, then joined and finished in one pass
// Every clip's video and audio are forced to the exact same length (whole frames), so lip sync can never drift.
// Voice-over clips can carry several audio pieces (pauses and filler words removed); the picture stays continuous.
// B-roll clips get a slightly stronger grade so they match the presenter shots.
// Arguments: output file, title start, clip list, title line 1, title line 2, title position, title box darkness, title duration, speed.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const IN = 'F:/video-automation/Input/raw.mp4';
const TMP = 'F:/video-automation/Work/clips';
const [OUT, T0s, clipStr, L1 = '', L2 = '', TYs, TAs, TDs, SPs] = process.argv.slice(2);
const T0 = parseFloat(T0s || '0.4'), T1 = T0 + parseFloat(TDs || '4');
const TY = parseFloat(TYs || '0.72'), TA = parseFloat(TAs || '0.45');   // title position (share of frame height) and box darkness
const SP = parseFloat(SPs || '1.1');                                     // speed-up from the brief
const BROLL_GRADE = 'eq=contrast=1.08:saturation=1.08,';                 // B-roll only: lifts the flat look a little
const FONT = 'C\\:/Windows/Fonts/arial.ttf', FONTB = 'C\\:/Windows/Fonts/arialbd.ttf';
const FPS = 30000 / 1001;

const ff = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });

try {
  const started = Date.now();
  fs.mkdirSync(TMP, { recursive: true });
  fs.readdirSync(TMP).forEach(f => fs.unlinkSync(path.join(TMP, f)));

  const clips = clipStr.split(';').filter(Boolean).map(s => {
    const [mode, v, a, dur, x, y, w, h, fh, fi, fo, au, br] = s.split('|');
    const audio = au ? au.split('+').map(p => p.split('~').map(Number)) : null;
    return { mode, v: +v, a: +a, dur: +dur, x: +x, y: +y, w: +w, h: +h, fh: +fh, fi: +(fi || 0.015), fo: +(fo || 0.015), audio, broll: br === '1' };
  });

  // 1. Cut every clip on its own: picture from v, sound from a (or from its speech pieces), both exactly N frames long
  const list = [];
  clips.forEach((c, i) => {
    const N = Math.max(1, Math.round(c.dur * FPS));   // exact number of frames
    const D = N / FPS;                                // exact clip length; the audio is forced to match
    const grade = c.broll ? BROLL_GRADE : '';
    let vf;
    if (c.mode === 'fit') {
      const fgScale = c.fh >= 1920 ? 'scale=-2:1920' : `scale=1080:${c.fh}`;
      vf = `split[f][b];[b]scale=-2:480,crop=270:480,boxblur=10,scale=1080:1920,eq=brightness=-0.06[g];[f]crop=${c.w}:${c.h}:${c.x}:${c.y},${fgScale}[h];[g][h]overlay=(W-w)/2:(H-h)/2,${grade}setsar=1`;
    } else {
      vf = `crop=${c.w}:${c.h}:${c.x}:${c.y},scale=1080:1920,${grade}setsar=1`;
    }
    const finish = `atrim=duration=${D.toFixed(6)},apad=whole_dur=${D.toFixed(6)},asetpts=PTS-STARTPTS,` +
                   `afade=t=in:d=${c.fi},afade=t=out:st=${Math.max(0, D - c.fo).toFixed(4)}:d=${c.fo}`;
    let aStart = c.a, aLen = D + 0.5, af;
    if (c.audio && c.audio.length > 1) {
      // several speech pieces: cut each one and join them, pauses and filler words left out
      aStart = c.audio[0][0];
      aLen = c.audio[c.audio.length - 1][1] - aStart + 0.5;
      const k = c.audio.length;
      const labels = c.audio.map((_, n) => `[p${n}]`).join('');
      const pieces = c.audio.map(([s, e], n) => `[p${n}]atrim=start=${(s - aStart).toFixed(3)}:end=${(e - aStart).toFixed(3)},asetpts=PTS-STARTPTS[q${n}]`).join(';');
      af = `[1:a]asplit=${k}${labels};${pieces};${c.audio.map((_, n) => `[q${n}]`).join('')}concat=n=${k}:v=0:a=1,${finish}[ao]`;
    } else {
      if (c.audio && c.audio.length === 1) aStart = c.audio[0][0];
      af = `[1:a]${finish}[ao]`;
    }
    const out = `${TMP}/clip_${String(i).padStart(2, '0')}.mkv`;
    ff(['-ss', c.v.toFixed(3), '-i', IN,
        '-ss', aStart.toFixed(3), '-t', aLen.toFixed(3), '-i', IN,
        '-filter_complex', `[0:v]${vf}[vo];${af}`, '-map', '[vo]', '-map', '[ao]',
        '-frames:v', String(N), '-r', '30000/1001',
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', out]);
    list.push(`file '${out}'`);
  });
  fs.writeFileSync(`${TMP}/list.txt`, list.join('\n'));

  // 2. Join and finish: colour, light smoothing, sharpening, speed from the brief, title card, clean audio
  const title = [];
  if (L1) title.push(`drawtext=fontfile='${FONTB}':text='${L1}':fontsize=58:fontcolor=white:x=(w-text_w)/2:y=h*${TY}:box=1:boxcolor=black@${TA}:boxborderw=18:enable='between(t,${T0},${T1})'`);
  if (L2) title.push(`drawtext=fontfile='${FONT}':text='${L2}':fontsize=42:fontcolor=white:x=(w-text_w)/2:y=h*${TY}+95:box=1:boxcolor=black@${TA}:boxborderw=14:enable='between(t,${T0},${T1})'`);
  const vf = [`eq=brightness=0.02:contrast=1.06:saturation=1.3,curves=preset=medium_contrast,hqdn3d=1.5:1.5:6:6,unsharp=5:5:0.6:5:5:0,setpts=PTS/${SP}`, ...title].join(',');
  const af = `highpass=f=80,afftdn=nf=-25,acompressor=threshold=-20dB:ratio=3:attack=10:release=200,loudnorm=I=-16:TP=-1.5:LRA=11,atempo=${SP}`;
  ff(['-f', 'concat', '-safe', '0', '-i', `${TMP}/list.txt`, '-vf', vf, '-af', af,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30000/1001',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', OUT]);

  console.log(JSON.stringify({ ok: true, out: OUT, clips: clips.length, title_y: TY, speed: SP, render_seconds: +((Date.now() - started) / 1000).toFixed(1) }));
} catch (e) {
  console.error(String((e.stderr && e.stderr.toString()) || e.message));
  process.exit(1);
}