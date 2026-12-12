'use client';

import { useEffect, useRef } from 'react';

/**
 * 作例カードのキービジュアルの背景。補正予算レポートの表紙と同じ、赤いお札が舞い落ちるアニメーション。
 * 紙を曲げた形を透視投影で描く。動きを減らす設定（prefers-reduced-motion）では描かない。
 */
export function FallingBills() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const cx = cv.getContext('2d');
    if (!cx) return;
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const P = 900;
    const N = 16;
    let W = 0;
    let H = 0;
    const size = () => {
      const r = cv.getBoundingClientRect();
      const d = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width;
      H = r.height;
      cv.width = W * d;
      cv.height = H * d;
      cx.setTransform(d, 0, 0, d, 0, 0);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(cv);

    const bills = Array.from({ length: 12 }, () => ({
      x: Math.random(), w: rnd(48, 92), o: rnd(0.12, 0.3), d: rnd(10, 18), ph: Math.random(), dx: rnd(-20, 20),
      r0: rnd(-0.9, 0.9), r1: rnd(-4.5, 4.5), rx: rnd(6, 19), ry: rnd(-6, 6), ca: rnd(0.9, 2), cw: rnd(1.3, 2.6), cp: rnd(0, 6.3), tw: rnd(-0.5, 0.5),
    }));

    let raf = 0;
    const draw = (ms: number) => {
      const t = ms / 1000;
      cx.clearRect(0, 0, W, H);
      for (const b of bills) {
        const p = (t / b.d + b.ph) % 1;
        const L = b.w;
        const hh = L / 2.1 / 2;
        const ox = W * b.x + b.dx * (p * 2 - 1) * 0.5 + Math.sin(t * 0.7 + b.cp) * 6;
        const oy = p * (H + 240) - 120;
        const th = b.ca * Math.sin(t * b.cw + b.cp);
        const az = b.r0 + (b.r1 - b.r0) * p;
        const ax = b.rx * p;
        const ay = b.ry * p + 0.5;
        const cz = Math.cos(az), sz = Math.sin(az), cX = Math.cos(ax), sX = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
        const f = (u: number, v: number): [number, number] => {
          const s = (u * L) / 2;
          let x: number;
          let z: number;
          if (Math.abs(th) < 1e-3) {
            x = s;
            z = 0;
          } else {
            const R = L / th;
            x = R * Math.sin(s / R);
            z = R * (1 - Math.cos(s / R)) - R * (1 - Math.cos(0.5 * th)) * 0.5;
          }
          const y = v * hh + u * v * b.tw * hh * 0.35;
          const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
          const y2 = y * cX - z1 * sX, z2 = y * sX + z1 * cX;
          const x3 = x1 * cz - y2 * sz, y3 = x1 * sz + y2 * cz;
          const k = P / (P + z2);
          return [ox + x3 * k, oy + y3 * k];
        };
        const ring = (u0: number, u1: number, v0: number, v1: number) => {
          cx.beginPath();
          for (let i = 0; i <= N; i++) {
            const q = f(u0 + ((u1 - u0) * i) / N, v0);
            if (i) cx.lineTo(q[0], q[1]);
            else cx.moveTo(q[0], q[1]);
          }
          for (let i = N; i >= 0; i--) {
            const q = f(u0 + ((u1 - u0) * i) / N, v1);
            cx.lineTo(q[0], q[1]);
          }
          cx.closePath();
        };
        cx.globalAlpha = b.o;
        ring(-1, 1, -1, 1);
        cx.fillStyle = '#D7372B';
        cx.fill();
        cx.strokeStyle = 'rgba(255,255,255,.6)';
        cx.lineWidth = 1.1;
        ring(-0.9, 0.9, -0.78, 0.78);
        cx.stroke();
        cx.beginPath();
        for (let i = 0; i <= 20; i++) {
          const a = (i / 20) * 6.2832;
          const q = f(Math.cos(a) * 0.17, Math.sin(a) * 0.36);
          if (i) cx.lineTo(q[0], q[1]);
          else cx.moveTo(q[0], q[1]);
        }
        cx.fillStyle = 'rgba(255,255,255,.5)';
        cx.fill();
      }
      cx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />;
}
