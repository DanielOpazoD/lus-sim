import type { Simulator } from '../app/simulator';
import type { BLineFrame } from '../measure/bLines';
import { beamToPixel } from '../ultrasound/sectorGeometry';
import { button, el } from './controls';

/** Al añadir una pareja solo pueden ganar el anterior ganador o los dos cuadros
 * de la pareja. El primero también participa en el cierre del ciclo. */
export function bReview(sim: Simulator) {
  const images = new Map<number[], HTMLCanvasElement>();
  let first: number[] | undefined;
  let chosen: BLineFrame;
  function capture(frame: BLineFrame, selected: BLineFrame) {
    chosen = selected;
    if (!frame.count || frame.confluent) return;
    first ??= frame.positions;
    const spare = [...images.keys()].find((k) => k !== first && k !== chosen.positions);
    const shot = spare ? images.get(spare)! : el('canvas');
    if (spare) images.delete(spare);
    const src = sim.renderer.canvas;
    if (shot.width !== src.width || shot.height !== src.height) {
      shot.width = src.width;
      shot.height = src.height;
    }
    shot.getContext('2d')!.drawImage(src, 0, 0);
    images.set(frame.positions, shot);
  }
  function show(host: HTMLElement) {
    if (!chosen || chosen.confluent || !chosen.count) return;
    const base = images.get(chosen.positions)!;
    images.clear();
    const layout = sim.renderer.display,
      tr = sim.transducer,
      depth = sim.bmode.depthMm;
    const { positions, pleuraMm, bestSpace } = chosen;
    const box = el('div', 'b-review'),
      sheet = el('canvas'),
      status = el('output');
    sheet.width = base.width;
    sheet.height = base.height;
    box.append(sheet, status);
    const marks = button(box, 'Marcas B', () => {
      on = !on;
      single = false;
      draw();
    });
    const scope = button(box, '1 espacio', () => {
      single = !single;
      draw();
    });
    scope.title = 'Espacio intercostal delimitado con más líneas B en este cuadro';
    let on = false,
      single = false;
    function draw() {
      marks.ariaPressed = String(on);
      scope.ariaPressed = String(single);
      sheet.hidden = scope.hidden = status.hidden = !on;
      if (!on) return;
      const ctx = sheet.getContext('2d')!;
      ctx.drawImage(base, 0, 0);
      const space = single ? bestSpace : undefined;
      const n = space?.count ?? positions.length;
      status.textContent =
        'Cuadro medido · ' +
        (single && !space ? 'Sin espacio delimitado' : (single ? 'Máximo' : 'Campo') + ' · ' + n + (n === 1 ? ' línea B' : ' líneas B'));
      if (single && !space) return;
      const point = (u: number, r: number) => beamToPixel(layout, tr, ((2 * u) / pleuraMm.length - 1) * tr.halfSector, r);
      const unit = Math.max(sheet.height / 600, 0.48 * Math.max(sheet.width / sheet.clientWidth, sheet.height / sheet.clientHeight));
      if (space) {
        ctx.strokeStyle = '#ffd261';
        ctx.lineWidth = 2 * unit;
        ctx.setLineDash([5 * unit, 4 * unit]);
        for (const i of [space.a, space.b]) {
          const p = point(i, 0),
            q = point(i, depth);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.fillStyle = '#47faff';
      ctx.strokeStyle = '#00151e';
      ctx.lineWidth = unit;
      const dots: { x: number; y: number }[] = [];
      for (const i of positions) {
        if (space && (i < space.a || i >= space.b)) continue;
        const p = point(i + 0.5, pleuraMm[i]);
        // En pantallas estrechas se desplaza solo el indicador. El trazo termina en el origen.
        let y = p.y;
        while (dots.some((d) => Math.hypot(p.x - d.x, y - d.y) < 11 * unit)) y -= 12 * unit;
        dots.push({ x: p.x, y });
        if (y !== p.y) {
          ctx.strokeStyle = '#fff';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x, y);
          ctx.stroke();
          ctx.strokeStyle = '#00151e';
        }
        ctx.beginPath();
        ctx.arc(p.x, y, 3.6 * unit, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    box.onwheel = (e) => e.stopPropagation();
    box.onpointerdown = (e) => e.stopPropagation();
    box.onkeydown = (e) => {
      if (e.key === 'Escape' && on) {
        e.preventDefault();
        on = false;
        single = false;
        draw();
        marks.focus();
      }
    };
    host.append(box);
    draw();
    const resize = new ResizeObserver(() => {
      if (on && sheet.clientHeight) draw();
    });
    resize.observe(sheet);
    return {
      box,
      dispose: () => {
        resize.disconnect();
        box.remove();
      },
    };
  }
  return { capture, show };
}
