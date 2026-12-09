// vision.js - EDITOR'S FIRST READ: logs every shot of the raw footage so the edit avoids problems from the start
// Cached: the same video file with the same log version reuses the saved shot log (no new AI cost).
// Add the word fresh after the cuts argument to force a new read.
const fs = require('fs');
const path = require('path');

const WORK = 'F:/video-automation/Work';
const IN = 'F:/video-automation/Input/raw.mp4';
const KEY = fs.readFileSync('F:/video-automation/secrets/anthropic_key.txt', 'utf8').trim();
const SCHEMA = 3;   // bump when the shot-log fields change, so old logs are not reused
const cuts = (process.argv[2] || '').split(',').filter(Boolean).map(Number);
const forceFresh = process.argv[3] === 'fresh';

// ===== CACHE: same video file (size + date) and same log version = reuse =====
const st = fs.statSync(IN);
const sourceKey = st.size + '-' + Math.round(st.mtimeMs);
const cachePath = path.join(WORK, 'visual.json');
if (!forceFresh && fs.existsSync(cachePath)) {
  try {
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (cached.shots && cached.schema === SCHEMA && cached.source_key === sourceKey) {
      console.log(JSON.stringify({ shot_count: cached.shots.length, cached: true, footage_notes: cached.footage_notes, shots: cached.shots }));
      process.exit(0);
    }
  } catch (e) { /* unreadable cache: do a fresh read */ }
}

const files = fs.readdirSync(WORK).filter(f => /^grid_\d+\.jpg$/.test(f)).sort();
const images = files.map(f => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(path.join(WORK, f)).toString('base64') }
}));

const brief = 'You are an experienced video editor doing the FIRST READ of raw footage, before any edit decisions are made. ' +
'Your job is to log every shot so the edit can avoid problems from the start instead of fixing them later. ' +
'The footage can be about anything (people, products, demonstrations), so describe what you actually see; do not assume a subject.\n\n' +
'You receive frame grids: each grid holds 16 frames sampled 2 per second, each stamped top-left with its time in seconds (ignore that label; it is not part of the footage). ' +
'You also get the exact times of detected camera changes.\n\n' +
'Describe the footage as a list of shots covering the whole video. Use camera changes as shot boundaries, and also split a shot when the content, the setup or the angle clearly changes. ' +
'All positions are fractions of the full frame: x from 0 (left) to 1 (right), y from 0 (top) to 1 (bottom).\n\n' +
'For every shot return:\n' +
'- start, end (seconds)\n' +
'- type: one of "presenter_to_camera", "presenter_other", "action_demo", "product_closeup", "cutaway", "black_or_transition", "other"\n' +
'- exercise: the action physically happening, in plain words (or "none")\n' +
'- face_visible: true/false\n' +
'- speaking_to_camera: true/false (mouth visible while talking)\n' +
'- eye_contact: "camera", "away", "mixed" or "n/a"\n' +
'- look_away: list of [start, end] moments the presenter looks away from camera (empty if none)\n' +
'- core: {"what":"...","x1":0,"x2":1,"y1":0,"y2":1} the TIGHT box around the essential subject that must never be cut, framed the way an editor would frame it for a vertical video: the body part performing the action and only as much of the limb as needed to read the movement (for example, for a wrist exercise: the hand and forearm, NOT the shoulder or chest), the product being demonstrated, or the presenter\'s head and shoulders. Props, boxes, furniture and background are NOT core. Cover the full movement range across the shot.\n' +
'- must_keep: {"what":"...","x1":0,"x2":1,"y1":0,"y2":1} the core PLUS useful context that is good to keep if possible (props, product box, hands, the device around the body part).\n' +
'- must_keep_cut_in_source: true only if the core is cut off by the frame edge so badly that the shot is unusable\n' +
'- edge_junk: {"left":0,"right":0,"top":0,"bottom":0} fraction of the frame to trim from each edge to remove distractions (curled or wavy mat edges, floor corners, gear, crew, clutter); 0 if clean; never trim into the core\n' +
'- framing_problems: short list (e.g. "camera tilted", "mic held in hand", "cable visible", "clutter in foreground"); empty if none\n' +
'- setup_id: "S1", "S2"... the same id means the same shooting setup (same outfit, hair, background and camera position); give a new id whenever any of these change\n' +
'- setup_description: short (outfit, hair, background, angle)\n' +
'- quality: "good", "ok" or "poor" (focus, lighting, stability)\n' +
'- issues: short list of other technical issues (e.g. "motion blur", "soft focus"); empty if none\n' +
'- subject_center_x: horizontal centre of the core\n' +
'- broll_ok: true if usable as B-roll over voice (no talking mouth on screen, clean action, core not cut)\n' +
'- editor_notes: anything else that could cause a problem in the edit (continuity risk, unfinished movement, partial or false-start take); empty string if none\n\n' +
'Also return footage_notes: a short list of general observations about the whole footage (structure, repeated takes, setups, recurring problems).\n\n' +
'Be precise and honest; do not invent details you cannot see. Keep every text field short.\n' +
'Return ONLY valid JSON: {"footage_notes":["..."],"shots":[{...}]}';

async function main() {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-sonnet-5-5',
      max_tokens: 32000,
      system: brief,
      messages: [{ role: 'user', content: [...images, { type: 'text', text: 'Camera changes (seconds): ' + cuts.join(', ') }] }]
    })
  });
  const data = await res.json();
  if (!res.ok) { console.error(JSON.stringify(data)); process.exit(1); }
  const text = data.content.filter(c => c.type === 'text').map(c => c.text).join('');
  fs.writeFileSync(path.join(WORK, 'visual_raw.txt'), text);
  let visual;
  try {
    visual = JSON.parse(text.replace(/```json|```/g, '').trim());
  } catch (e) {
    console.error('Could not read the shot log as JSON. stop_reason=' + data.stop_reason + ' usage=' + JSON.stringify(data.usage) + '. Raw answer saved to Work\\visual_raw.txt');
    process.exit(1);
  }
  visual.schema = SCHEMA;
  visual.source_key = sourceKey;
  fs.writeFileSync(cachePath, JSON.stringify(visual, null, 2));
  console.log(JSON.stringify({ shot_count: visual.shots.length, cached: false, stop_reason: data.stop_reason, usage: data.usage, footage_notes: visual.footage_notes, shots: visual.shots }));
}
main().catch(e => { console.error(e.message); process.exit(1); });