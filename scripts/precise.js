// precise.js - PRECISION PASS on only the shots the edit might use (cheap, and far more accurate than the first read)
//  1) FRAMING: for every B-roll picture (own picture, chosen, backups), one MOTION TRAIL image (all moments blended into one)
//     -> core box (subject through its whole movement), body box (everything a title must not cover), stability and focus check
//  2) EYE CONTACT: the presenter's face at 6 frames per second around every on-camera take -> exact look-away times
// Input: "b:v_start:dur;s:a_start:a_end;..."   Output: Work/precise.json
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORK = 'F:/video-automation/Work';
const IN = 'F:/video-automation/Input/raw.mp4';
const TMP = WORK + '/precise';
const KEY = fs.readFileSync('F:/video-automation/secrets/anthropic_key.txt', 'utf8').trim();
const FONT = 'C\\:/Windows/Fonts/arial.ttf';
const shots = JSON.parse(fs.readFileSync(WORK + '/visual.json', 'utf8')).shots;
const shotAt = t => shots.find(s => t >= s.start && t < s.end) || shots[shots.length - 1];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ff = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
const img = file => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(file).toString('base64') } });
const MAX_IMAGES = 95;   // stay under the per-request image limit

async function main() {
  const jobs = (process.argv[2] || '').split(';').filter(Boolean).map(x => { const [k, p, q] = x.split(':'); return { k, p: +p, q: +q }; });
  fs.mkdirSync(TMP, { recursive: true });
  fs.readdirSync(TMP).forEach(f => fs.unlinkSync(path.join(TMP, f)));
  const content = [], pictures = [], eyes = [];
  let images = 0;

  // 1. Framing: one motion trail per picture (8 moments across the picture blended together)
  jobs.filter(j => j.k === 'b').forEach((j, i) => {
    if (images >= MAX_IMAGES) return;
    const id = 'P' + i;
    const trail = `${TMP}/${id}.jpg`;
    const len = Math.max(0.5, j.q - 0.2), n = 8;
    ff(['-ss', (j.p + 0.1).toFixed(2), '-t', len.toFixed(2), '-i', IN, '-vf', `fps=${(n / len).toFixed(3)},scale=1280:-2,tmix=frames=${n}`, '-update', '1', '-q:v', '3', trail]);
    content.push({ type: 'text', text: `${id}: B-roll picture from ${j.p}s, ${j.q}s long, shown as a MOTION TRAIL (every moment blended together; anything that moves appears as ghosts).` });
    content.push(img(trail));
    images++;
    pictures.push({ id, v: j.p, dur: j.q });
  });

  // 2. Eye contact: the presenter's head at 6 frames per second, from 1 s before to 1 s after each on-camera take
  jobs.filter(j => j.k === 's').forEach((j, i) => {
    if (images >= MAX_IMAGES) return;
    const id = 'E' + i;
    const from = Math.max(0, j.p - 1), to = j.q + 1;
    const c = shotAt(j.p + 0.01).core || { x1: 0.2, x2: 0.8, y1: 0.1, y2: 0.9 };
    const cw = c.x2 - c.x1, chh = c.y2 - c.y1;
    const hx1 = clamp(c.x1 + cw * 0.1, 0, 1), hx2 = clamp(c.x2 - cw * 0.1, 0, 1);   // head region: middle of the core box
    const hy1 = clamp(c.y1 - 0.03, 0, 1), hy2 = clamp(c.y1 + chh * 0.55, 0, 1);      // top part of the core box
    ff(['-ss', from.toFixed(2), '-t', (to - from).toFixed(2), '-i', IN, '-vf',
        `fps=6,crop=iw*${(hx2 - hx1).toFixed(3)}:ih*${(hy2 - hy1).toFixed(3)}:iw*${hx1.toFixed(3)}:ih*${hy1.toFixed(3)},scale=320:-2,` +
        `drawtext=fontfile='${FONT}':text='%{pts\\:flt\\:${from.toFixed(2)}}':x=4:y=4:fontsize=18:fontcolor=yellow:box=1:boxcolor=black@0.7,tile=6x4`,
        '-q:v', '3', `${TMP}/${id}_%02d.jpg`]);
    const files = fs.readdirSync(TMP).filter(f => f.startsWith(id + '_')).sort();
    if (images + files.length > MAX_IMAGES) return;
    eyes.push({ id, from: +from.toFixed(2), to: +to.toFixed(2) });
    content.push({ type: 'text', text: `${id}: the presenter's face from ${from.toFixed(2)}s to ${to.toFixed(2)}s, 6 frames per second, each stamped with its time.` });
    files.forEach(f => { content.push(img(path.join(TMP, f))); images++; });
  });

  if (!content.length) { console.log(JSON.stringify({ pictures: [], eyes: [] })); return; }

  const brief = 'You are a precise video editor doing the framing, stability, focus and eye-contact check on the shots an edit for a vertical 9:16 video may use.\n\n' +
    'FRAMING (P0, P1, ...): each picture is shown as a MOTION TRAIL: every moment of the picture blended into one image, so anything that moves appears as ghosts. ' +
    'Coordinates: x from 0 at the left edge to 1 at the right edge, y from 0 at the top to 1 at the bottom.\n' +
    '- "core": ONE tight box that contains the essential subject in EVERY position it reaches, including all ghost positions: the body part performing the action ' +
    'and only as much of the limb as needed to read it, or the product or model being shown (example for a wrist exercise: the hand and forearm, not the shoulder or chest). ' +
    'If the hands are holding or showing the subject (e.g. a model held up to the camera), the hands and the object are the core. ' +
    'Props, boxes, furniture and background are NOT core. Measure the outermost ghost edges exactly.\n' +
    '- "body": ONE box around EVERYTHING a title card must not cover: every visible part of the person (legs, arms, clothing, face) and the product or props being shown.\n\n' +
    'STABILITY: judge only what CHANGES during the picture. Set "stable": false if a hand or object ENTERS or LEAVES the frame, a prop or object is moved, pushed or repositioned (ghosts of it in two places), ' +
    'the subject touches, bumps or knocks into a prop, the subject leaves the frame, or the camera moves. ' +
    'NOT problems: a hand, object or prop that stays still for the whole picture; normal movement of the exercise itself; hands holding, turning or showing the object that IS the subject. ' +
    'Give the reason in "problem" (under 15 words).\n' +
    'FOCUS: set "sharp": false if the subject is out of focus or smeared by motion blur so it would look soft on a phone.\n\n' +
    'EYE CONTACT (E0, E1, ...): close-ups of the presenter at 6 frames per second, each stamped with its time in seconds. ' +
    "List every period where the presenter's eyes are NOT looking into the camera lens (looking down at notes, to the side, up, or eyes closed longer than a normal blink). " +
    'Use the stamped times: start a period at the first frame that looks away and end it at the last frame that looks away. If the presenter looks at the lens throughout, return an empty list.\n\n' +
    'Return ONLY valid JSON: {"pictures":[{"id":"P0","core":{"x1":0,"x2":1,"y1":0,"y2":1},"body":{"x1":0,"x2":1,"y1":0,"y2":1},"stable":true,"sharp":true,"problem":""}],"eyes":[{"id":"E0","look_away":[[0,0]]}]}';

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 12000, system: brief, messages: [{ role: 'user', content }] })
  });
  const data = await res.json();
  if (!res.ok) { console.error(JSON.stringify(data)); process.exit(1); }
  const text = data.content.filter(c => c.type === 'text').map(c => c.text).join('');
  fs.writeFileSync(WORK + '/precise_raw.txt', text);
  let r;
  try { r = JSON.parse(text.replace(/```json|```/g, '').trim()); }
  catch (e) { console.error('Could not read the precision pass as JSON. stop_reason=' + data.stop_reason + '. Raw answer saved to Work\\precise_raw.txt'); process.exit(1); }

  const result = {
    pictures: pictures.map(p => {
      const x = (r.pictures || []).find(x => x.id === p.id) || {};
      return { ...p, core: x.core || null, body: x.body || null, stable: x.stable !== false, sharp: x.sharp !== false, problem: x.problem || '' };
    }),
    eyes: eyes.map(e => ({ ...e, look_away: ((r.eyes || []).find(x => x.id === e.id) || {}).look_away || [] })),
    images_sent: images,
    usage: data.usage
  };
  fs.writeFileSync(WORK + '/precise.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
main().catch(e => { console.error(String((e.stderr && e.stderr.toString()) || e.message)); process.exit(1); });