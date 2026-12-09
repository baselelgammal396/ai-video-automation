// looks.js - groups every shot into CAMERA LOOKS (shots that would look nearly the same if cut together)
// and tags what each shot shows (product, model, accessory, exercise, presenter, static).
// One cheap Sonnet call with one small thumbnail per shot. Cached per source video (size + date), like the first read.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORK = 'F:/video-automation/Work';
const IN = 'F:/video-automation/Input/raw.mp4';
const TMP = WORK + '/looks';
const OUTF = WORK + '/looks.json';
const SCHEMA = 3;
const KEY = fs.readFileSync('F:/video-automation/secrets/anthropic_key.txt', 'utf8').trim();
const ff = args => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
const img = file => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(file).toString('base64') } });

async function main() {
  const shots = JSON.parse(fs.readFileSync(WORK + '/visual.json', 'utf8')).shots;
  // The product and its parts come from the brief, so any product can be recognised
  let product = 'the product';
  try {
    const B = JSON.parse(fs.readFileSync('F:/video-automation/config/brief.json', 'utf8'));
    product = (B.product || product) +
      (B.hero_product ? '. Hero product: ' + B.hero_product : '') +
      ((B.product_parts || []).length ? '. Parts (any shot clearly showing one shows the product): ' + B.product_parts.join('; ') : '');
  } catch (e) {}
  const st = fs.statSync(IN);
  const key = `${st.size}-${Math.round(st.mtimeMs)}-${shots.length}-${SCHEMA}`;

  // Cached: same video, same shot list, same schema -> reuse (pass "fresh" to force a new read)
  if (process.argv[2] !== 'fresh' && fs.existsSync(OUTF)) {
    const c = JSON.parse(fs.readFileSync(OUTF, 'utf8'));
    if (c.key === key) { console.log(JSON.stringify({ ...c, cached: true })); return; }
  }

  fs.mkdirSync(TMP, { recursive: true });
  fs.readdirSync(TMP).forEach(f => fs.unlinkSync(path.join(TMP, f)));
  const content = [], ids = [];
  let skipped = 0;
  shots.forEach((s, k) => {
    if (s.type === 'black_or_transition' || s.end - s.start < 0.5) return;
    if (ids.length >= 95) { skipped++; return; }
    const f = `${TMP}/S${k}.jpg`;
    ff(['-ss', ((s.start + s.end) / 2).toFixed(2), '-i', IN, '-vf', 'scale=480:-2', '-frames:v', '1', '-q:v', '4', f]);
    content.push({ type: 'text', text: `Shot #${k} (${s.start}-${s.end}s). First read says: ${s.exercise || s.type}; notes: ${s.editor_notes || 'none'}` });
    content.push(img(f));
    ids.push(k);
  });
  if (!ids.length) { console.log(JSON.stringify({ key, looks: [], shots: {} })); return; }

  const brief = `You group the shots of a raw video into CAMERA LOOKS and tag what each shot shows. Each image is the middle frame of one shot.\nThe product in this video: ${product}.\n\n` +
    'CAMERA LOOK = what a VIEWER would see as "the same shot again" if the two were cut together. ' +
    'Shots of the same subject in the same location from a similar side or angle are ONE look, even if the camera moved a little, zoomed, or a prop was added, removed or moved. ' +
    'Only a clearly different view makes a new look: e.g. front view vs side view, standing vs seated, a body part bare vs in a device, close-up of an object in the hands vs the body part on the floor, presenter vs the subject. ' +
    'When in doubt, MERGE: it is worse to call two near-identical shots different than the other way round.\n' +
    'Give each look an id (L1, L2, ...) and a short name (under 8 words).\n\n' +
    'TAGS for each shot, all that apply: "presenter" (person talking to camera), "product" (the product or any of its parts being used or shown), "hero" (the hero product itself is clearly visible), ' +
    '"model" (an anatomical model such as a skeleton, in use or held), "accessory" (other objects that are not the product), "exercise" (a body part doing an exercise), ' +
    '"static" (almost nothing moves; reads as idle or a hold), "other". ' +
    'Set "shows_product" to true if the product or any of its parts is clearly visible and identifiable in the shot.\n\n' +
    'Return ONLY valid JSON: {"looks":[{"id":"L1","name":"..."}],"shots":[{"shot":0,"look":"L1","tags":["exercise"],"shows_product":false}]}';

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 6000, system: brief, messages: [{ role: 'user', content }] })
  });
  const data = await res.json();
  if (!res.ok) { console.error(JSON.stringify(data)); process.exit(1); }
  const text = data.content.filter(c => c.type === 'text').map(c => c.text).join('');
  fs.writeFileSync(WORK + '/looks_raw.txt', text);
  let r;
  try { r = JSON.parse(text.replace(/```json|```/g, '').trim()); }
  catch (e) { console.error('Could not read the looks as JSON. stop_reason=' + data.stop_reason + '. Raw answer saved to Work\\looks_raw.txt'); process.exit(1); }

  const out = { key, looks: r.looks || [], shots: {}, skipped_shots: skipped, usage: data.usage };
  (r.shots || []).forEach(x => { out.shots[x.shot] = { look: x.look, tags: x.tags || [], shows_product: !!x.shows_product }; });
  fs.writeFileSync(OUTF, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
}
main().catch(e => { console.error(String((e.stderr && e.stderr.toString()) || e.message)); process.exit(1); });