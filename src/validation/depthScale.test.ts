import { it, expect } from 'vitest';
import { drawRuler } from '../ui/displays';

function scale(depthMm: number, height: number, ratio: number) {
  const labels: { text: string; y: number }[] = [];
  const ticks: number[] = [];
  const ctx = {
    save() {},
    restore() {},
    beginPath() {},
    stroke() {},
    closePath() {},
    fill() {},
    lineTo() {},
    moveTo(x: number, y: number) {
      ticks.push(y / ratio);
    },
    fillText(text: string, _x: number, y: number) {
      labels.push({ text, y: y / ratio });
    },
  } as unknown as CanvasRenderingContext2D;
  drawRuler(ctx, { x: 100 * ratio, top: 8 * ratio, bottom: (8 + height) * ratio, ratio, depthMm, focusMm: depthMm / 3 });
  return { labels, ticks };
}

it('la regla B y M marca el fondo exacto, también a medio centímetro, y no solapa cifras', () => {
  for (const height of [47, 82, 200, 563]) {
    for (let d = 60; d <= 240; d += 5) {
      const { labels, ticks } = scale(d, height, 1);
      expect(labels[0]).toEqual({ text: '0', y: 8 });
      expect(labels.at(-1)).toEqual({ text: String(d / 10).replace('.', ','), y: height + 8 });
      expect(ticks.at(-2)).toBeCloseTo(height + 8, 8);
      expect(ticks.at(-1)).toBeCloseTo(8 + height / 3, 8);
      for (const [i, l] of labels.entries()) {
        expect(l.y).toBeCloseTo(8 + (Number(l.text.replace(',', '.')) * 10 * height) / d, 8);
        if (i) expect(l.y - labels[i - 1].y).toBeGreaterThanOrEqual(12.99);
      }
      expect(scale(d, height, 2)).toEqual({ labels, ticks });
    }
  }
});
