import type { Camera } from 'three';
import { coords, type Layout } from './layout';
import { wireKey, type Circuit } from './physics';
import type { Wire } from './solver';
import './bench.css';

// Keyboard, touch and drag use the same terminal pair operation.
// Buttons are projected from the CAD posts and never alter OrbitControls.
export class Wiring {
  private readonly layer = document.createElement('div');
  private readonly bar = document.createElement('div');
  private readonly history: Pick<Circuit, 'wires' | 'custom' | 'fault' | 'high'>[] = [];
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private start = '';
  private readonly ghost = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly trail = document.createElementNS(this.ghost.namespaceURI, 'path');
  private current = '';
  active = false;
  message = '';
  constructor(
    private p: Circuit,
    private invalidate: () => void,
  ) {
    this.layer.className = 'patch-layer';
    this.bar.className = 'patch-toolbar';
    // Space activates the focused terminal. Don't pass it on to the global
    // play shortcut, which would close the switch while the student is wiring.
    this.layer.onkeydown = (e) => {
      if (e.code === 'Space') e.stopPropagation();
    };
    this.ghost.append(this.trail);
    this.bar.innerHTML =
      '<b>自由接线</b><button data-patch="undo">撤销</button><button data-patch="clear">拆除全部</button><button data-patch="default">示范接线</button><button data-patch="done">完成</button>';
    this.bar.onclick = (e) => {
      const id = (e.target as HTMLElement).dataset.patch;
      if (id === 'done') return this.set(false);
      if (id === 'undo') {
        const old = this.history.pop();
        if (old) {
          if (old.custom) this.p.edit(old.wires);
          else {
            this.p.high = old.high;
            this.p.fault = old.fault;
            this.p.preset();
          }
        }
      }
      if (id === 'clear') this.edit([]);
      if (id === 'default') {
        this.remember();
        if (this.p.meterLesson && !this.p.wires.some((w) => w.some((t) => /^[AV][LH]$/.test(t))))
          this.p.high = true;
        this.p.preset();
      }
      this.select('');
      this.invalidate();
    };
    this.layer.append(this.ghost, this.bar);
  }
  private select(t: string) {
    this.start = t;
    this.message = t
      ? '再选一个接线柱连接，再次连接同一对端子可拆线。'
      : '拖动或依次点两个接线柱连线，点导线可拆下。';
    for (const [key, b] of this.buttons) b.setAttribute('aria-pressed', String(t === key));
    this.trail.removeAttribute('d');
    this.invalidate();
  }
  private remember() {
    // Circuit replaces the wire list on every edit. Preserve preset metadata
    // as well, so undo also restores its diagram, range and fault controls.
    const { wires, custom, fault, high } = this.p;
    this.history.push({ wires, custom, fault, high });
  }
  private edit(w: Wire[]) {
    this.remember();
    this.p.edit(w);
    this.select('');
  }
  private pair(a: string, b: string) {
    if (!a || !b || a === b) return this.select('');
    const w: Wire = [a, b],
      key = wireKey(w),
      list = this.p.wires;
    if (list.some((e) => wireKey(e) === key)) this.edit(list.filter((e) => wireKey(e) !== key));
    else if (
      ['AH', 'AL', 'VH', 'VL'].some((red) => {
        const other = red[0] + (red[1] === 'H' ? 'L' : 'H');
        return w.includes(red) && (w.includes(other) || list.some((e) => e.includes(other)));
      })
    ) {
      this.select('');
      this.message = '同一只表只能选择一个红色量程柱，请先拆下原表线。';
    } else if ([a, b].some((t) => list.filter((e) => e.includes(t)).length >= 3)) {
      this.select('');
      this.message = '这个接线柱已有三条线，请先拆下一条。';
    } else this.edit([...list, w]);
  }
  remove(i: number) {
    if (this.active) this.edit(this.p.wires.filter((_, j) => i !== j));
  }
  set(active: boolean) {
    this.active = active;
    this.history.length = 0;
    if (active) {
      this.p.setSwitch(false);
      document.body.append(this.layer);
      this.select('');
    } else {
      this.layer.remove();
      this.select('');
      this.message = '';
    }
    this.invalidate();
  }
  private add(id: string, name: string) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.post = id;
    b.textContent = name;
    b.setAttribute('aria-label', '接线柱 ' + name);
    this.buttons.set(id, b);
    this.layer.append(b);
    let origin = [0, 0];
    b.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      origin = [e.clientX, e.clientY];
      b.setPointerCapture(e.pointerId);
    };
    b.onpointermove = (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const [x, y] = origin;
      this.trail.setAttribute(
        'd',
        `M${x} ${y} Q${(x + e.clientX) / 2} ${(y + e.clientY) / 2 + 28} ${e.clientX} ${e.clientY}`,
      );
    };
    b.onpointercancel = () => this.select('');
    b.onpointerup = (e) => {
      this.trail.removeAttribute('d');
      if (!e.isPrimary || e.button !== 0) return;
      const other = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.dataset.post;
      if (other && other !== id) this.pair(id, other);
      else if (Math.hypot(origin[0] - e.clientX, origin[1] - e.clientY) < 8) b.click();
    };
    b.onclick = (e) => {
      if (!e.detail) this.start ? this.pair(this.start, id) : this.select(id);
    };
  }
  update(l: Layout, camera: Camera) {
    if (!this.active) return;
    const id = Object.keys(l.posts).join('-') + this.p.load;
    if (this.current !== id) {
      this.current = id;
      this.buttons.forEach((b) => b.remove());
      this.buttons.clear();
      for (const [key, post] of Object.entries(l.posts)) this.add(key, post.name);
    }
    const taken: Array<[number, number, number]> = [];
    for (const [key, b] of this.buttons) {
      const v = coords(l.posts[key]).project(camera);
      const x = Math.round(((v.x + 1) * innerWidth) / 2),
        y = Math.round(((1 - v.y) * innerHeight) / 2);
      const width = 18 + Array.from(b.textContent!).length * 10;
      let z = y;
      for (
        let i = 0;
        i < 5 && taken.some(([a, c, w]) => Math.abs(a - x) < (width + w) / 2 && Math.abs(c - z) < 27);
        i++
      )
        z -= 28;
      taken.push([x, z, width]);
      b.style.transform = 'translate(' + x + 'px,' + z + 'px) translate(-50%,-50%)';
    }
    this.bar.style.top = document.getElementById('top-bar')!.getBoundingClientRect().bottom + 9 + 'px';
  }
  dispose() {
    this.layer.remove();
  }
}
