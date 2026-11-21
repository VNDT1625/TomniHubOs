import { ellipse, rounded, strokeLine, busy, sleeping, UCON_STATE_COLORS, type UconBotPose } from './uconBotScene';
import type { UconEyes } from './uconBotConfig';

// Neutral ceramic and dark visor remain independent of the agent's status hue.
const METAL = '#eff3f9';

const DARK = '#111a2a';
const ACCENT = '#4eabff';

const shellPaint = (c: CanvasRenderingContext2D): CanvasGradient => {
  const g = c.createLinearGradient(44, 31, 173, 154);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.28, '#f8fbff');
  g.addColorStop(0.58, METAL);
  g.addColorStop(0.83, '#b6c5d8');
  g.addColorStop(1, '#6c82a3');
  return g;
};
const jointPaint = (c: CanvasRenderingContext2D): CanvasGradient => {
  const g = c.createLinearGradient(46, 138, 181, 204);
  g.addColorStop(0, '#566981');
  g.addColorStop(0.44, '#1b2b42');
  g.addColorStop(1, '#0b1423');
  return g;
};
function ring(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number): void {
  ellipse(c, x, y, rx, ry);
  c.fill();
  c.stroke();
}
/** Boots and shins: a true full-body silhouette even without a handheld prop. */
function legs(c: CanvasRenderingContext2D): void {
  c.save();
  c.fillStyle = jointPaint(c);
  c.strokeStyle = '#3b506a';
  c.lineWidth = 2;
  for (const side of [-1, 1]) {
    c.save();
    c.translate(110, 0);
    c.scale(side, 1);
    c.translate(-110, 0);
    c.fillStyle = '#1b2c45';
    ring(c, 94, 181, 12.5, 12);
    c.fillStyle = shellPaint(c);
    c.strokeStyle = '#8195b2';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(84, 186);
    c.quadraticCurveTo(77, 196, 79, 203);
    c.quadraticCurveTo(82, 211, 97, 209);
    c.quadraticCurveTo(109, 205, 105, 196);
    c.lineTo(102, 185);
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = '#0e1b2e';
    rounded(c, 75, 201, 34, 10, 5);
    c.fill();
    c.strokeStyle = '#536b8d';
    c.lineWidth = 1.3;
    c.stroke();
    c.strokeStyle = ACCENT;
    c.globalAlpha = 0.65;
    strokeLine(c, [79, 201, 103, 201]);
    c.globalAlpha = 1;
    c.restore();
  }
  c.restore();
}
/** Articulated shoulder, forearm and mitten fingers; compact enough for 36px minis. */
function arms(c: CanvasRenderingContext2D, p: UconBotPose): void {
  c.save();
  const floating = p.detail === 'mini' ? 0 : Math.sin(p.time * 1.7) * 1.5;
  for (const side of [-1, 1]) {
    c.save();
    c.translate(110, 0);
    c.scale(side, 1);
    c.translate(-110, 0);
    c.fillStyle = jointPaint(c);
    c.strokeStyle = '#556e8a';
    c.lineWidth = 2;
    ring(c, 72, 156, 13, 13);
    c.save();
    c.translate(70, 155);
    c.rotate(side === -1 ? 0.08 + floating * 0.012 : -0.1 - floating * 0.012);
    c.fillStyle = shellPaint(c);
    c.strokeStyle = '#7a90aa';
    c.lineWidth = 2;
    rounded(c, -17, -4, 27, 22, 10);
    c.fill();
    c.stroke();
    c.strokeStyle = '#a7bad3';
    strokeLine(c, [-9, 2, 1, 2]);
    c.fillStyle = '#15243b';
    ring(c, -18, 11, 8, 8);
    c.fillStyle = shellPaint(c);
    rounded(c, -33, 6, 23, 19, 8);
    c.fill();
    c.stroke();
    // Three readable fingers with joint gaps; the left hand is gently raised.
    c.fillStyle = '#eff5fd';
    c.strokeStyle = '#53657c';
    c.lineWidth = 1.3;
    for (let i = 0; i < 3; i++) {
      rounded(c, -34 + i * 7.2, -1 - (i === 1 ? 3 : 0), 6.5, 14, 3.1);
      c.fill();
      c.stroke();
    }
    c.restore();
    c.restore();
  }
  c.restore();
}
function cloak(c: CanvasRenderingContext2D, pose: UconBotPose): void {
  const type = pose.appearance.outfit;
  if (type !== 'cloak' && type !== 'robe') return;
  c.save();
  const g = c.createLinearGradient(69, 137, 151, 207);
  g.addColorStop(0, type === 'robe' ? '#f4f1ee' : '#80b4f9');
  g.addColorStop(0.56, '#45699b');
  g.addColorStop(1, '#1a3254');
  c.fillStyle = g;
  c.strokeStyle = '#748eb0';
  c.lineWidth = 1.8;
  c.beginPath();
  c.moveTo(86, 141);
  c.bezierCurveTo(52, 144, 53, 179, 40, 196);
  c.quadraticCurveTo(68, 208, 94, 187);
  c.quadraticCurveTo(115, 204, 146, 192);
  c.quadraticCurveTo(178, 209, 184, 192);
  c.bezierCurveTo(166, 165, 154, 145, 134, 139);
  c.closePath();
  c.fill();
  c.stroke();
  c.restore();
}
function torso(c: CanvasRenderingContext2D, p: UconBotPose): void {
  c.save();
  c.strokeStyle = '#425671';
  c.fillStyle = jointPaint(c);
  c.lineWidth = 1.7;
  rounded(c, 96, 137, 28, 19, 8);
  c.fill();
  c.stroke();
  // Compact white armored body below an oversized head.
  c.fillStyle = shellPaint(c);
  c.strokeStyle = '#7e95b3';
  c.lineWidth = 2.1;
  c.beginPath();
  c.moveTo(93, 142);
  c.quadraticCurveTo(110, 137, 127, 142);
  c.bezierCurveTo(144, 150, 144, 178, 132, 187);
  c.quadraticCurveTo(110, 195, 88, 187);
  c.bezierCurveTo(76, 177, 77, 151, 93, 142);
  c.closePath();
  c.fill();
  c.stroke();
  c.strokeStyle = '#ffffff';
  c.lineWidth = 1.8;
  c.globalAlpha = 0.7;
  c.beginPath();
  c.moveTo(88, 153);
  c.quadraticCurveTo(110, 144, 132, 153);
  c.stroke();
  c.globalAlpha = 1;
  const outfit = p.appearance.outfit;
  if (outfit === 'jacket' || outfit === 'uniform') {
    c.fillStyle = DARK;
    c.beginPath();
    c.moveTo(87, 152);
    c.lineTo(104, 177);
    c.lineTo(91, 180);
    c.closePath();
    c.fill();
    c.beginPath();
    c.moveTo(133, 152);
    c.lineTo(116, 177);
    c.lineTo(129, 180);
    c.closePath();
    c.fill();
  } else if (outfit === 'armor') {
    c.fillStyle = '#465e83';
    rounded(c, 89, 149, 42, 29, 8);
    c.fill();
    c.strokeStyle = '#dbe6f6';
    c.stroke();
  } else if (outfit === 'cloak' || outfit === 'robe') {
    c.fillStyle = '#253f60';
    c.beginPath();
    c.moveTo(90, 150);
    c.lineTo(110, 170);
    c.lineTo(130, 150);
    c.lineTo(122, 179);
    c.lineTo(98, 179);
    c.closePath();
    c.fill();
  }
  if (p.appearance.apron && p.appearance.apron !== 'none') {
    c.fillStyle =
      p.appearance.apron === 'chef'
        ? '#f9eddb'
        : p.appearance.apron === 'mechanic'
          ? '#93a6b4'
          : p.appearance.apron === 'lab'
            ? '#dfedf5'
            : '#b9bcab';
    c.strokeStyle = '#7588a0';
    c.lineWidth = 1.4;
    rounded(c, 100, 155, 20, 30, 4);
    c.fill();
    c.stroke();
    c.strokeStyle = '#d2e0ef';
    strokeLine(c, [100, 159, 95, 149, 91, 152]);
    strokeLine(c, [120, 159, 125, 149, 129, 152]);
  }
  // Native core LED is never the provider's emblem (CLI marks are painted later).
  c.fillStyle = '#101c30';
  c.strokeStyle = '#87a0be';
  c.lineWidth = 2;
  ring(c, 110, 159, 12.5, 12.5);
  c.fillStyle = UCON_STATE_COLORS[p.state];
  c.shadowColor = c.fillStyle as string;
  c.shadowBlur = sleeping(p.state) || p.detail === 'mini' ? 0 : 5;
  ellipse(c, 110, 159, 4.2, 4.2);
  c.fill();
  c.shadowBlur = 0;
  c.strokeStyle = '#6780a0';
  strokeLine(c, [91, 184, 129, 184]);
  c.restore();
}
function ears(c: CanvasRenderingContext2D, p: UconBotPose): void {
  const style = p.appearance.ears;
  c.save();
  for (const side of [-1, 1]) {
    c.save();
    c.translate(110, 0);
    c.scale(side, 1);
    c.translate(-110, 0);
    if (style === 'fin' || style === 'wing') {
      c.fillStyle = shellPaint(c);
      c.strokeStyle = '#869bb3';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(55, 79);
      c.lineTo(style === 'wing' ? 28 : 37, style === 'wing' ? 43 : 50);
      c.quadraticCurveTo(24, 71, 43, 106);
      c.closePath();
      c.fill();
      c.stroke();
    } else if (style === 'antenna') {
      c.strokeStyle = '#8da7c7';
      c.lineWidth = 3;
      strokeLine(c, [57, 70, 40, 44, 39, 30]);
      c.fillStyle = UCON_STATE_COLORS[p.state];
      ellipse(c, 39, 29, 4, 4);
      c.fill();
    } else if (style === 'square') {
      c.fillStyle = '#d4e1f1';
      c.strokeStyle = '#5b6f8b';
      c.lineWidth = 1.8;
      rounded(c, 28, 74, 25, 30, 6);
      c.fill();
      c.stroke();
    } else if (style === 'round') {
      c.fillStyle = '#dce9f9';
      c.strokeStyle = '#6e819b';
      c.lineWidth = 2;
      ellipse(c, 44, 88, 16, 25);
      c.fill();
      c.stroke();
    }
    // Every robot retains the signature acoustic dock from the reference.
    c.fillStyle = '#111b2d';
    c.strokeStyle = '#7c92ae';
    c.lineWidth = 2.1;
    ring(c, 43, 92, 15, 24);
    c.fillStyle = shellPaint(c);
    c.strokeStyle = '#c3d2e7';
    c.lineWidth = 1.7;
    ring(c, 43, 92, 11, 19);
    c.fillStyle = '#132440';
    c.strokeStyle = ACCENT;
    c.lineWidth = 1.7;
    ring(c, 43, 92, 6, 13);
    c.globalAlpha = 0.65;
    c.strokeStyle = '#e0f5ff';
    c.lineWidth = 1.1;
    c.beginPath();
    c.ellipse(43, 92, 8.5, 16.5, 0, -0.9, 0.9);
    c.stroke();
    c.restore();
  }
  c.restore();
}
function helmet(c: CanvasRenderingContext2D): void {
  c.save();
  // Compact rear shell, high white crown, glazed face window and curved chin.
  c.fillStyle = '#101a2b';
  c.strokeStyle = '#7c90ae';
  c.lineWidth = 2;
  ellipse(c, 110, 86, 63, 64);
  c.fill();
  c.stroke();
  c.fillStyle = shellPaint(c);
  c.strokeStyle = '#879bb5';
  c.lineWidth = 2.7;
  c.beginPath();
  c.moveTo(52, 79);
  c.bezierCurveTo(52, 42, 77, 25, 108, 24);
  c.bezierCurveTo(145, 23, 168, 44, 170, 81);
  c.lineTo(167, 113);
  c.bezierCurveTo(161, 137, 137, 148, 110, 149);
  c.bezierCurveTo(83, 148, 59, 137, 53, 114);
  c.closePath();
  c.fill();
  c.stroke();
  // Crown seam, top specular and side seam sell the ceramic material.
  c.strokeStyle = '#ffffff';
  c.lineWidth = 3;
  c.globalAlpha = 0.82;
  c.beginPath();
  c.moveTo(65, 65);
  c.bezierCurveTo(73, 39, 88, 34, 115, 32);
  c.stroke();
  c.globalAlpha = 1;
  c.strokeStyle = '#8197b3';
  c.lineWidth = 1.5;
  c.beginPath();
  c.moveTo(81, 41);
  c.quadraticCurveTo(110, 29, 139, 41);
  c.stroke();
  // Helmet visor's sculpted thick dark bezel (wide rather than perfectly round).
  c.fillStyle = '#0a111e';
  c.strokeStyle = '#6b86a6';
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(63, 68);
  c.bezierCurveTo(81, 51, 139, 51, 157, 68);
  c.bezierCurveTo(164, 77, 163, 105, 156, 117);
  c.bezierCurveTo(141, 133, 79, 133, 64, 117);
  c.bezierCurveTo(57, 105, 56, 78, 63, 68);
  c.closePath();
  c.fill();
  c.stroke();
  const glass = c.createLinearGradient(75, 54, 147, 130);
  glass.addColorStop(0, '#344766');
  glass.addColorStop(0.22, '#0a1628');
  glass.addColorStop(0.63, '#030810');
  glass.addColorStop(1, '#101e34');
  c.fillStyle = glass;
  c.beginPath();
  c.moveTo(66, 73);
  c.bezierCurveTo(86, 59, 135, 59, 154, 73);
  c.bezierCurveTo(158, 83, 156, 103, 149, 113);
  c.bezierCurveTo(134, 125, 85, 126, 70, 113);
  c.bezierCurveTo(63, 103, 62, 83, 66, 73);
  c.closePath();
  c.fill();
  c.strokeStyle = '#9fb6d2';
  c.lineWidth = 1;
  c.globalAlpha = 0.6;
  c.stroke();
  // Controlled glass reflection; no costly filters or texture decoding.
  c.strokeStyle = '#e8f3ff';
  c.globalAlpha = 0.28;
  c.lineWidth = 4.5;
  c.beginPath();
  c.moveTo(76, 69);
  c.quadraticCurveTo(109, 57, 147, 70);
  c.stroke();
  c.globalAlpha = 0.16;
  c.lineWidth = 7;
  c.beginPath();
  c.moveTo(73, 81);
  c.quadraticCurveTo(68, 96, 76, 109);
  c.stroke();
  c.globalAlpha = 1;
  // Pale lower jaw with a narrow signature-blue seam.
  c.strokeStyle = '#eaf5ff';
  c.lineWidth = 3.4;
  c.beginPath();
  c.moveTo(69, 120);
  c.quadraticCurveTo(110, 149, 151, 120);
  c.stroke();
  c.strokeStyle = ACCENT;
  c.lineWidth = 1.7;
  c.globalAlpha = 0.78;
  c.beginPath();
  c.moveTo(84, 137);
  c.quadraticCurveTo(110, 148, 136, 137);
  c.stroke();
  c.restore();
}

function headwear(c: CanvasRenderingContext2D, p: UconBotPose): void {
  const a = p.appearance.headwear;
  if (a === 'none') return;
  c.save();
  c.fillStyle = '#6c85b1';
  c.strokeStyle = '#d2e3fb';
  c.lineWidth = 2;
  if (a === 'cap' || a === 'visor') {
    c.beginPath();
    c.moveTo(63, 51);
    c.quadraticCurveTo(110, 8, 157, 51);
    c.lineTo(159, a === 'visor' ? 60 : 56);
    c.quadraticCurveTo(110, a === 'visor' ? 35 : 47, 61, 58);
    c.closePath();
    c.fill();
    c.stroke();
    if (a === 'visor') {
      c.lineWidth = 5;
      strokeLine(c, [66, 56, 154, 56]);
    }
  } else if (a === 'crown') {
    c.beginPath();
    c.moveTo(73, 41);
    c.lineTo(67, 14);
    c.lineTo(90, 28);
    c.lineTo(110, 5);
    c.lineTo(130, 28);
    c.lineTo(153, 14);
    c.lineTo(147, 41);
    c.closePath();
    c.fill();
    c.stroke();
  } else if (a === 'hood') {
    c.beginPath();
    c.arc(110, 87, 68, 3.8, 5.65);
    c.strokeStyle = '#9caed4';
    c.lineWidth = 11;
    c.stroke();
  } else if (a === 'headset') {
    c.beginPath();
    c.arc(110, 90, 66, 3.6, 5.8);
    c.strokeStyle = '#465b80';
    c.lineWidth = 7;
    c.stroke();
    c.fillStyle = '#92a8d3';
    rounded(c, 38, 89, 13, 25, 4);
    c.fill();
    rounded(c, 169, 89, 13, 25, 4);
    c.fill();
  }
  c.restore();
}
function glyph(c: CanvasRenderingContext2D, eyes: UconEyes): void {
  const y = 86;
  if (eyes === 'code') {
    c.font = 'bold 23px ui-monospace, Consolas, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('</>', 110, y + 5);
  } else if (eyes === 'terminal') {
    strokeLine(c, [88, 82, 99, 91, 88, 100]);
    strokeLine(c, [105, 101, 131, 101]);
  } else if (eyes === 'app') {
    for (const x of [95, 113])
      for (const yy of [77, 95]) {
        rounded(c, x, yy, 12, 12, 3);
        c.fill();
      }
  } else if (eyes === 'scan') {
    ellipse(c, 108, 88, 15, 15);
    c.stroke();
    strokeLine(c, [118, 100, 131, 111]);
    strokeLine(c, [83, 91, 92, 91]);
  } else if (eyes === 'nodes') {
    c.lineWidth = 2.5;
    strokeLine(c, [90, 98, 110, 77, 130, 98, 90, 98]);
    for (const [x, yy] of [
      [90, 98],
      [110, 77],
      [130, 98],
    ]) {
      ellipse(c, x, yy, 4.5, 4.5);
      c.fill();
    }
  } else if (eyes === 'shield') {
    c.beginPath();
    c.moveTo(110, 69);
    c.lineTo(129, 76);
    c.lineTo(124, 102);
    c.lineTo(110, 113);
    c.lineTo(96, 102);
    c.lineTo(91, 76);
    c.closePath();
    c.stroke();
    strokeLine(c, [102, 90, 108, 96, 120, 83]);
  } else if (eyes === 'chart') {
    for (const [x, h] of [
      [89, 9],
      [103, 20],
      [117, 15],
      [131, 29],
    ]) {
      rounded(c, x, 111 - h, 9, h, 2);
      c.fill();
    }
  } else if (eyes === 'chat') {
    rounded(c, 89, 77, 42, 27, 10);
    c.stroke();
    for (const x of [98, 110, 122]) {
      ellipse(c, x, 90, 2.5, 2.5);
      c.fill();
    }
  } else if (eyes === 'spark') {
    strokeLine(c, [110, 69, 114, 87, 130, 91, 114, 95, 110, 113, 106, 95, 90, 91, 106, 87, 110, 69]);
  } else {
    for (const x of [91, 129]) {
      if (eyes === 'smile') {
        c.beginPath();
        c.arc(x, y + 4, 8, 3.35, 6.08);
        c.stroke();
      } else {
        ellipse(c, x, 90, 7, 8);
        c.fill();
      }
    }
  }
}

function face(c: CanvasRenderingContext2D, p: UconBotPose): void {
  c.save();
  const color = UCON_STATE_COLORS[p.state];
  c.strokeStyle = color;
  c.fillStyle = color;
  c.lineWidth = 3.7;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.shadowColor = color;
  c.shadowBlur = p.detail === 'mini' || sleeping(p.state) ? 0 : 8;
  c.globalAlpha = sleeping(p.state) ? 0.4 : 1;
  if (sleeping(p.state)) {
    strokeLine(c, [84, 91, 98, 91]);
    strokeLine(c, [122, 91, 136, 91]);
  } else if (p.state === 'error') {
    for (const x of [91, 129]) {
      strokeLine(c, [x - 6, 81, x + 6, 94]);
      strokeLine(c, [x + 6, 81, x - 6, 94]);
    }
  } else if (p.state === 'needs_input' || p.state === 'warning') {
    c.font = 'bold 34px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('?', 110, 92);
  } else if (p.state === 'thinking' && !p.taskGlyph) {
    c.save();
    c.translate(110, 91);
    c.rotate(p.time * 0.8);
    for (let i = 0; i < 5; i++) {
      c.save();
      c.rotate((i * Math.PI * 2) / 5);
      strokeLine(c, [3, 0, 11, -9, 8, -18]);
      c.restore();
    }
    c.restore();
  } else {
    glyph(c, p.taskGlyph ?? (busy(p.state) ? 'dots' : p.appearance.eyes));
  }
  c.shadowBlur = 0;
  if (p.detail === 'full' && p.appearance.nose !== 'none') {
    c.globalAlpha = 0.45;
    if (p.appearance.nose === 'dot') {
      ellipse(c, 110, 110, 2.4, 2.4);
      c.fill();
    } else if (p.appearance.nose === 'plate') {
      rounded(c, 105, 106, 10, 6, 2);
      c.fill();
    } else {
      strokeLine(c, [110, 106, 106, 114, 114, 114]);
    }
  }
  if (p.detail === 'full' && p.appearance.mouth !== 'none') {
    c.globalAlpha = 0.75;
    c.lineWidth = 2.5;
    if (p.appearance.mouth === 'speaker' || p.state === 'speaking') {
      ellipse(c, 110, 122, 4, 3 + (p.state === 'speaking' ? Math.abs(Math.sin(p.time * 8)) * 3 : 0));
      c.stroke();
    } else if (p.appearance.mouth === 'grin') {
      c.beginPath();
      c.arc(110, 112, 10, 0.22, 2.9);
      c.stroke();
    } else if (p.appearance.mouth === 'soft') {
      c.beginPath();
      c.arc(110, 117, 7, 0.32, 2.82);
      c.stroke();
    } else {
      strokeLine(c, [102, 120, 118, 120]);
    }
  }
  if (p.detail === 'full' && p.appearance.beard !== 'none') {
    c.globalAlpha = 0.74;
    c.strokeStyle = '#b6c9ed';
    c.fillStyle = '#849dc7';
    if (p.appearance.beard === 'short') {
      c.beginPath();
      c.arc(110, 119, 13, 0.25, 2.9);
      c.stroke();
    } else if (p.appearance.beard === 'sage') {
      c.beginPath();
      c.moveTo(101, 124);
      c.quadraticCurveTo(108, 151, 110, 140);
      c.quadraticCurveTo(120, 143, 120, 124);
      c.fill();
    } else {
      strokeLine(c, [94, 119, 106, 132, 110, 127, 114, 132, 126, 119]);
    }
  }
  c.restore();
}

function prop(c: CanvasRenderingContext2D, p: UconBotPose): void {
  const type = p.appearance.prop;
  if (type === 'none') return;
  c.save();
  c.translate(160, 164);
  if (p.detail === 'mini') c.scale(0.66, 0.66);
  c.strokeStyle = '#bbd2f8';
  c.fillStyle = '#344969';
  c.lineWidth = 3;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  if (type === 'tablet' || type === 'book') {
    c.rotate(0.16);
    rounded(c, -12, -18, 28, 34, 4);
    c.fill();
    c.stroke();
    c.strokeStyle = UCON_STATE_COLORS[p.state];
    c.lineWidth = 2;
    strokeLine(c, [-5, -10, 9, -10]);
    strokeLine(c, [-5, -3, 6, -3]);
  } else if (type === 'wrench') {
    c.rotate(0.5);
    strokeLine(c, [0, -17, 0, 21]);
    c.beginPath();
    c.arc(0, -21, 10, Math.PI * 0.19, Math.PI * 0.82);
    c.stroke();
  } else if (type === 'staff' || type === 'brush') {
    strokeLine(c, [0, 20, 3, -27]);
    c.fillStyle = UCON_STATE_COLORS[p.state];
    ellipse(c, 3, -27, type === 'staff' ? 9 : 6, 8);
    c.fill();
  } else if (type === 'shield') {
    c.beginPath();
    c.moveTo(0, -21);
    c.lineTo(18, -14);
    c.lineTo(14, 14);
    c.lineTo(0, 23);
    c.lineTo(-13, 14);
    c.lineTo(-18, -14);
    c.closePath();
    c.fill();
    c.stroke();
  } else if (type === 'orb') {
    c.fillStyle = UCON_STATE_COLORS[p.state];
    c.shadowBlur = 9;
    c.shadowColor = c.fillStyle as string;
    ellipse(c, 0, 0, 12, 12);
    c.fill();
  } else if (type === 'scanner') {
    rounded(c, -15, -9, 28, 20, 5);
    c.fill();
    c.stroke();
    strokeLine(c, [-9, -14, 5, -14]);
  }
  // One visible hand holds the tool; props remain static character accessories.
  c.shadowBlur = 0;
  c.fillStyle = METAL;
  ellipse(c, -15, 9, 7, 7);
  c.fill();
  c.restore();
}

/** Paint slots in anatomical order. Outfit and props belong to the session identity, not its status. */
export function paintUconParts(c: CanvasRenderingContext2D, p: UconBotPose): void {
  c.save();
  c.translate(0, Math.sin(p.time * 1.5) * (p.detail === 'mini' ? 0.8 : 2));
  if (p.isSubagent) {
    c.translate(110, 116);
    c.scale(0.88, 0.88);
    c.translate(-110, -116);
  }
  cloak(c, p);
  legs(c);
  arms(c, p);
  torso(c, p);
  helmet(c);
  ears(c, p);
  headwear(c, p);
  face(c, p);
  prop(c, p);
  c.restore();
}
