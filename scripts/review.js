// review.js - QA reviewer: Fable watches the rendered video (as frame grids) and lists problems with fixes
// Standards come from config\brief.json (this video) and config\editorial_rules.json (house rules), so nothing here is client-specific.
const fs = require('fs');
const path = require('path');

const WORK = 'F:/video-automation/Work';
const KEY = fs.readFileSync('F:/video-automation/secrets/anthropic_key.txt', 'utf8').trim();
const BRIEF = JSON.parse(fs.readFileSync('F:/video-automation/config/brief.json', 'utf8'));
let RULES = { soft: [] };
try { RULES = JSON.parse(fs.readFileSync('F:/video-automation/config/editorial_rules.json', 'utf8')); } catch (e) { /* no rules file: brief only */ }
const timeline = process.argv[2] || '';

const files = fs.readdirSync(WORK).filter(f => /^review_\d+\.jpg$/.test(f)).sort();
if (!files.length) { console.error('No review grids found in Work (review_*.jpg). Run "Make review grids" first.'); process.exit(1); }
const images = files.map(f => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(path.join(WORK, f)).toString('base64') }
}));

const titleText = [BRIEF.title_line_1, BRIEF.title_line_2].filter(Boolean).join(' / ');
const brief = `You are a senior short-form video editor doing quality control on a vertical 9:16 promotional video for ${BRIEF.brand}, featuring ${BRIEF.presenter} and ${BRIEF.product}. ` +
'You see frame grids of the FINISHED video, sampled 3 frames per second, each stamped top-left with its time in seconds in the finished video.\n\n' +
'Edit timeline in order (role:picture_type:framing_mode:seconds_before_speedup): ' + timeline + '\n\n' +
'CLIENT REQUIREMENTS:\n' + (BRIEF.requirements || []).map(r => '- ' + r).join('\n') + '\n\n' +
'VIDEO STRUCTURE:\n' + (BRIEF.structure || []).map((s, i) => (i + 1) + '. ' + s).join('\n') + '\n\n' +
'HOUSE EDITORIAL RULES:\n' + (RULES.soft || []).map(r => '- ' + r).join('\n') + '\n\n' +
'VISUAL STANDARDS:\n' +
'- Vertical 9:16. The subject (body parts in action, the product, the movement) is fully visible, never cut off at the edges.\n' +
'- Edge junk (curled mat edges, clutter, gear) cropped out; composition looks intentional and professional.\n' +
'- When the presenter is on screen talking, the presenter looks at the camera.\n' +
'- Short-form pacing: the picture changes every 2 to 5 seconds; no shot held too long; no repetitive back-and-forth between the same angles.\n' +
'- No flash cuts (shots under 1 second) and no jarring jumps.\n' +
(titleText ? `- Title card "${titleText}" readable in the first seconds and not covering the subject.\n` : '') +
'- Colour natural and vibrant, not over-processed. Skin looks natural, never plastic.\n\n' +
'BY DESIGN (do not report these as problems): this is Version 1, so it has no captions, no music, no on-screen text hook and no end card. ' +
'Wide shots may intentionally use a full-width picture over a blurred background ("fit" mode); judge whether that looks clean and professional, not whether it exists. ' +
'The title position is chosen automatically to avoid the subject. Pauses and filler words inside voice-over are removed on purpose.\n\n' +
'BEYOND THESE STANDARDS: the list above is not complete. Also use your own professional judgment and report anything else that weakens the video, ' +
'for example awkward or unmotivated cuts, B-roll that does not match what is being said, a weak or slow hook, confusing flow between sections, ' +
'inconsistent look between shots, distracting objects, anything that looks amateur, or anything that would make a viewer scroll away. ' +
'Report these with category "beyond_standards". Do not invent problems; only report what you can actually see.\n\n' +
'Review it like a demanding client would. Be specific and use the frame timestamps. ' +
'Report at most 12 issues, most important first, and keep each text field under 30 words.\n' +
'Return ONLY valid JSON: {"verdict":"...","score_out_of_10":0,"issues":[{"t_start":0,"t_end":0,"category":"framing|pacing|eye_contact|repetition|flash_cut|title|colour|continuity|beyond_standards","severity":"high|medium|low","problem":"...","fix":"..."}],"strengths":["..."]}';

async function main() {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'claude-fable-5-2', max_tokens: 16000, system: brief,
      messages: [{ role: 'user', content: [...images, { type: 'text', text: 'Review this finished video and return the JSON.' }] }]
    })
  });
  const data = await res.json();
  if (!res.ok) { console.error(JSON.stringify(data)); process.exit(1); }
  const text = data.content.filter(c => c.type === 'text').map(c => c.text).join('');
  fs.writeFileSync(WORK + '/review_raw.txt', text);
  let r;
  try { r = JSON.parse(text.replace(/```json|```/g, '').trim()); }
  catch (e) { console.error('Could not read the review as JSON. stop_reason=' + data.stop_reason + '. Raw answer saved to Work\\review_raw.txt'); process.exit(1); }
  const result = { ...r, grids: files.length, usage: data.usage };
  fs.writeFileSync(WORK + '/review.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
main().catch(e => { console.error(String(e.message || e)); process.exit(1); });