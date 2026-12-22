// The main story on the screen (D-052, R-1216): the log on L, with the story's task, the clues and what has
// happened, and a card with the scene each time a step is done, or a choice is to be made.
import { COL, VIEW_W, VIEW_H } from '../config.js';
import { FACTIONS } from '../sim/sides.js';
import { storyLog, stepOf, currentStep } from '../sim/questline.js';
import { jobText, timeLeft } from '../sim/jobs.js';
import { rect } from './draw.js';

// Lines of text no wider than `w`, broken between words. The font is upper case only.
export function wrap(font, text, w) {
  const out = [];
  let line = '';
  for (const word of String(text).toUpperCase().split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (font.width(next) > w && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

const shade = (ctx) => {
  ctx.globalAlpha = 0.78;
  ctx.fillStyle = '#05050a';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.globalAlpha = 1;
};
const BOX = { x: 48, y: 22, w: VIEW_W - 96, h: VIEW_H - 44 };

export function drawStoryLog(ctx, font, state, view) {
  shade(ctx);
  rect(ctx, BOX.x, BOX.y, BOX.w, BOX.h, COL.panel, COL.line);
  const left = BOX.x + 14;
  // The story and the jobs on the left, the ship's messages on the right (MD4, D-187).
  const width = Math.round(BOX.w * 0.58) - 28;
  drawMessages(ctx, font, state, view);
  font.draw(ctx, 'LOG', left, BOX.y + 10, COL.text, { scale: 2 });
  font.draw(ctx, 'L OR CLICK  CLOSE', BOX.x + BOX.w - 14, BOX.y + 14, COL.dim, { align: 'r' });
  const log = storyLog(state);
  let y = BOX.y + 40;
  let limit = BOX.y + BOX.h - 14;
  const line = (text, color = COL.dim) => {
    for (const l of wrap(font, text, width)) {
      if (y > limit) return;
      font.draw(ctx, l, left, y, color);
      y += 11;
    }
  };
  if (!log) {
    line('THERE IS NO STORY IN A TEST GAME.');
    y += 6;
    font.draw(ctx, 'SIDE MISSIONS', left, y, COL.captain);
    y += 13;
    drawJobLines(state, line);
    return;
  }
  font.draw(ctx, 'THE STORY', left, y, COL.captain);
  font.draw(ctx, `STEP ${Math.min(log.done.length + 1, log.of)} OF ${log.of}`, left + width, y, COL.dim, {
    align: 'r',
  });
  y += 14;
  if (log.finished) line('THE WAY TO THE END IS OPEN.', COL.acid[2]);
  else if (log.step) {
    line(log.step.goal, COL.text);
    if (log.step.goalFound && log.found) line(log.step.goalFound, COL.text);
    if (log.step.hidden && !log.found) line(log.step.fallback, COL.faint);
  }
  y += 6;
  // The side missions always have their room at the bottom: the clues and the steps done above them are as many as
  // fit, the steps newest first and each whole or not at all (B-363).
  let jobRows = 0;
  drawJobLines(state, (text) => (jobRows += wrap(font, text, width).length));
  const floor = BOX.y + BOX.h - 14 - 6 - 13 - jobRows * 11;
  limit = floor - 11;
  if (log.clues.length) {
    font.draw(ctx, 'CLUES', left, y, COL.captain);
    y += 13;
    for (const c of log.clues) line('·  ' + c.text);
    y += 6;
  }
  const done = [];
  let at = y + 13;
  for (const st of log.done.slice(-4).reverse()) {
    const rows = wrap(font, '·  ' + (st.goalFound || st.goal), width).length;
    if (at + rows * 11 > floor) break;
    done.push(st);
    at += rows * 11;
  }
  if (done.length) {
    font.draw(ctx, 'DONE', left, y, COL.captain);
    y += 13;
    for (const st of done) line('·  ' + (st.goalFound || st.goal), COL.faint);
    y += 6;
  }
  y = Math.min(y, floor + 6);
  limit = BOX.y + BOX.h - 14;
  font.draw(ctx, 'SIDE MISSIONS', left, y, COL.captain);
  y += 13;
  drawJobLines(state, line);
}

// The ship's latest messages, newest first, as many as fit (MD4): what went by in a fight can be read here.
function drawMessages(ctx, font, state, view) {
  const x = BOX.x + Math.round(BOX.w * 0.58);
  const width = BOX.x + BOX.w - 14 - x;
  rect(ctx, x - 8, BOX.y + 36, 1, BOX.h - 50, COL.line);
  font.draw(ctx, "SHIP'S MESSAGES", x, BOX.y + 40, COL.captain);
  let y = BOX.y + 54;
  const kept = (view && view.messages) || [];
  if (!kept.length) font.draw(ctx, 'NOTHING YET.', x, y, COL.faint);
  for (const m of [...kept].reverse()) {
    const ago = Math.max(0, Math.round(state.time - m.at));
    const when = ago < 60 ? `${ago} S AGO` : `${Math.floor(ago / 60)} MIN AGO`;
    const lines = wrap(font, m.text, width);
    if (y + lines.length * 11 + 10 > BOX.y + BOX.h - 8) break;
    font.draw(ctx, when, x, y, COL.faint);
    y += 10;
    for (const l of lines) {
      font.draw(ctx, l, x, y, m.color || COL.dim);
      y += 11;
    }
    y += 3;
  }
}

// The side missions the crew holds (D-073): what to do, the pay, and the time left of those that have a limit.
function drawJobLines(state, line) {
  const taken = state.jobs ? state.jobs.taken : [];
  if (!taken.length) return line('NONE. JOBS ARE TAKEN AT THE TABLE IN THE BAR OF A BASE.', COL.faint);
  for (const j of taken) {
    const left = timeLeft(state, j);
    const time =
      left === null ? '' : `  ·  ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} LEFT`;
    line(`·  ${jobText(state, j)}  ·  ${j.pay} CR${time}`, left !== null && left < 60 ? COL.ember[2] : COL.dim);
  }
}

// The card for a step: its scene and what was said on the radio, or, at a choice, the two options.
export function drawStoryCard(ctx, font, state, index, mouse) {
  const st = stepOf(state, index);
  if (!st) return [];
  shade(ctx);
  rect(ctx, BOX.x, BOX.y, BOX.w, BOX.h, COL.panel, COL.line);
  const left = BOX.x + 14;
  const width = BOX.w - 28;
  let y = BOX.y + 12;
  font.draw(ctx, 'THE STORY', left, y, COL.captain);
  y += 16;
  const line = (text, color) => {
    for (const l of wrap(font, text, width)) {
      font.draw(ctx, l, left, y, color);
      y += 11;
    }
    y += 4;
  };
  for (const p of st.scene) line(p, COL.text);
  const choosing = state.story.choosing && currentStep(state) === st;
  const buttons = [];
  if (choosing) {
    st.options.forEach((o, k) => {
      const lines = wrap(font, `${k + 1}  GIVE IT TO ${FACTIONS[o.side].name}`, width - 12);
      const h = lines.length * 11 + 8;
      const lit = mouse && mouse.x >= left && mouse.x < left + width && mouse.y >= y && mouse.y < y + h;
      rect(ctx, left, y, width, h, lit ? '#1c2140' : '#141420', lit ? COL.ion[2] : COL.line);
      lines.forEach((l, i) => font.draw(ctx, l, left + 6, y + 5 + i * 11, COL.ochre[2]));
      buttons.push({ name: 'story.' + k, x: left, y, w: width, h });
      y += h + 6;
    });
    font.draw(ctx, '1 OR 2, OR CLICK, TO CHOOSE', BOX.x + BOX.w - 14, BOX.y + BOX.h - 14, COL.dim, { align: 'r' });
  } else {
    const radio = [...st.radio];
    if (st.options && state.story.picks[st.index] !== undefined)
      radio.unshift(...st.options[state.story.picks[st.index]].radio);
    for (const r of radio) line(`RADIO  ${r.from}:  ${r.text}`, COL.ochre[2]);
    font.draw(ctx, 'ENTER OR CLICK  GO ON', BOX.x + BOX.w - 14, BOX.y + BOX.h - 14, COL.dim, { align: 'r' });
  }
  return buttons;
}
