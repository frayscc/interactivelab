/**
 * Bench convention (Sculta X right, Y away, Z up).
 * φ is positive counterclockwise as seen from the front brush end.
 * B = -X. Positive winding current d→c→b→a flows along +Y on cd.
 * I × B therefore lifts cd and pushes ab down, giving τφ ∝ I cos φ.
 * Motion gives the reciprocal emf ∝ -ω cos φ by v × B. Both current
 * and emf are relative signals. A single visible turn represents a winding,
 * with time and lamp brightness scaled for demonstration.
 */
import { Galvanometer } from '../electromagnetic-induction/galvanometer';
export type Load = 'lamp' | 'meter' | 'led';
export type MachineId = 'dc-motor' | 'ac-generator';
export type Fault = 'normal' | 'open' | 'jam';
const H = 1 / 1600;
const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
const CRANK_SPEED = Math.PI; // 1 revolution in 2 demonstration seconds
const HALF_SLOT = 1.2 / 9.5; // slot half-width / brush track radius (mm)
const STEP_ANGLES = [0, 80, 90, 100, 180, 260, 270, 280];
const AC_ANGLES = [0, 90, 180, 270];
const normalized = (angle: number) => ((angle % TAU) + TAU) % TAU;

export class RotaryPhysics {
  readonly motor: boolean;
  theta = 0;
  omega = 0;
  switchClosed: boolean;
  switchAnim: number;
  playing = false;
  simSpeed = 1;
  fault: Fault = 'normal';
  driving = false;
  handCranking = false;
  private stillSeconds = 0;
  load: Load = 'lamp';
  readonly meter = new Galvanometer();
  private meterRemainder = 0;
  private manualSettle = false;
  get loadTitle() { return this.load === 'lamp' ? '灯泡' : this.load === 'meter' ? '电流计' : '双 LED'; }
  get ledColor() { return this.load !== 'led' || !this.current ? null : this.current > 0 ? 'green' : 'red'; }
  // Brush A is connected via the switch to the black terminal of the
  // galvanometer. Positive winding current thus drives a LEFT deflection.
  private advanceMeter(dt:number) {
    if (this.load !== 'meter') return false;
    const target = Math.max(-50, Math.min(50, -46 * this.current)) || 0;
    if (target === this.meter.pointerDeg && !this.meter.settling) return false;
    this.meterRemainder += dt;
    while (this.meterRemainder >= H-1e-12) {
      this.meter.tick(target);
      this.meterRemainder -= H;
    }
    return true;
  }
  reversed = false;
  fast = false;
  private accum = 0;
  private stepTarget: number | null = null;

  constructor(id: MachineId) {
    this.motor = id === 'dc-motor';
    this.switchClosed = !this.motor;
    this.switchAnim = +this.switchClosed;
  }

  get angle() { return normalized(this.theta); }
  get degrees() { return Math.round(this.angle / DEG) % 360; }
  get cos() {
    const cosine = Math.cos(this.theta);
    // Pointer projection can introduce a sub-microradian error at a zero crossing.
    return Math.abs(cosine) < 1e-6 ? 0 : cosine;
  }

  // A and B are stationary. E is bonded to a, F to d. In the generator
  // the axial offset of brushes keeps the connection fixed through 360°.
  get connection(): 0 | 1 | -1 {
    if (!this.motor) return 1;
    return Math.abs(this.cos) <= HALF_SLOT ? 0 : this.cos > 0 ? 1 : -1;
  }

  get conducting() {
    return this.switchClosed && this.switchAnim >= 0.99 && this.fault !== 'open' && this.connection !== 0;
  }

  get emf() {
    return -this.omega * this.cos / (this.motor ? 18 : 2 * CRANK_SPEED);
  }

  // Signed current relative to the copper winding. No inductive tail across
  // a split-ring opening. Back emf opposes the applied motor voltage.
  get current() {
    if (!this.conducting) return 0;
    // Relative units. Oppositely oriented diodes with equal threshold,
    // internal series resistance and negligible reverse leakage.
    if (this.load === 'led') return Math.sign(this.emf)*Math.max(0, Math.abs(this.emf)-0.105);
    return (this.motor ? this.connection : 0) + this.emf;
  }
  get brushCurrent() { return this.current * this.connection; }
  get torque() { return this.current * this.cos; }
  get brightness() { return this.motor || this.load !== 'lamp' ? 0 : Math.min(1, this.current ** 2); }
  get stage() {
    if (this.fault !== 'normal') return -1;
    if (!this.motor) {
      if (!this.omega) return -1;
      if (Math.abs(this.cos) < 0.08) return Math.sin(this.theta) < 0 ? 1 : 3;
      return this.emf > 0 ? 0 : 2;
    }
    if (!this.switchClosed || this.switchAnim < 0.99) return -1;
    if (this.connection === 0) return 2;
    const phase = this.angle % Math.PI;
    if (phase < 12 * DEG || phase > 168 * DEG) return 0;
    return phase < Math.PI / 2 ? 1 : 3;
  }

  reset() {
    this.load = 'lamp';
    this.manualSettle = false;
    this.meter.reset();
    this.meterRemainder = 0;
    this.theta = this.omega = this.accum = 0;
    this.drive(false);
    this.switchClosed = !this.motor;
    this.switchAnim = +this.switchClosed;
    this.fast = this.reversed = false;
    this.fault = 'normal';
    this.simSpeed = 1;
  }

  setPlaying(value: boolean) {
    this.stepTarget = null;
    // Freezing a hand-driven snapshot keeps the instantaneous voltage available
    // for inspection. Further pointer events cannot move the frozen rotor.
    if (this.handCranking && !value) this.handCranking = false;
    if (value && !this.motor && !this.driving) this.drive(true);
    if (value && this.motor && !this.switchClosed && !this.omega) this.switchClosed = true;
    this.playing = value;
    this.manualSettle = false;
  }

  toggleSwitch() {
    this.switchClosed = !this.switchClosed;
    this.manualSettle = !this.playing;
    this.stepTarget = null;
    if (this.motor && this.switchClosed) this.playing = true;
  }

  setFault(id: string) {
    if (id !== 'normal' && id !== 'open' && id !== 'jam') return;
    this.fault = id;
    this.manualSettle = !this.playing;
    this.stepTarget = null;
    if (id === 'jam') this.drive(false);
    if (this.motor && this.switchClosed && id === 'normal') this.playing = true;
  }

  private drive(value: boolean) {
    this.stepTarget = null;
    this.handCranking = false;
    this.driving = value && this.fault !== 'jam';
    this.playing = this.driving;
    this.omega = !this.driving ? 0 : (this.reversed ? 1 : -1) * CRANK_SPEED * (this.fast ? 2 : 1);
  }

  beginCrank() {
    if (this.motor || this.fault === 'jam') return;
    this.drive(false);
    this.accum = this.stillSeconds = 0;
    this.handCranking = this.playing = true;
  }

  // The hand prescribes displacement, not a torque. Apply it once, in real
  // time, even if the automatic demonstration was previously in slow motion.
  turnCrank(delta: number, seconds: number) {
    if (!this.handCranking || !Number.isFinite(delta) || !Number.isFinite(seconds) || !delta) return;
    this.theta += delta;
    const dt = Math.max(0.001, seconds);
    const speed = delta / dt;
    // Smooth the derivative of quantised pointer positions. A genuine reversal
    // must change the polarity at once, never after several frames of lag.
    const retain = this.omega * speed > 0 ? Math.exp(-dt / 0.038) : 0;
    this.omega = this.omega * retain + speed * (1 - retain);
    this.stillSeconds = 0;
  }

  endCrank() {
    if (this.handCranking) this.drive(false);
  }

  action(id: string) {
    if (!this.motor && id === 'load') {
      this.load = this.load === 'lamp' ? 'meter' : this.load === 'meter' ? 'led' : 'lamp';
      this.meter.reset();
      this.meterRemainder = 0;
      this.manualSettle = !this.playing && this.load === 'meter';
      return;
    }
    this.stepTarget = null;
    if (this.motor) {
      if (id === 'commutate' || id === 'neutral') {
        this.fault = 'normal';
        this.accum = 0;
        this.playing = false;
        this.switchClosed = id === 'commutate';
        this.switchAnim = +this.switchClosed;
        this.theta = this.switchClosed ? 80 * DEG : Math.PI / 2;
        this.omega = this.switchClosed ? 4 : 0;
      } else if (id === 'push' && this.fault !== 'jam') {
        this.omega = Math.max(this.omega, 2.5);
        this.playing = true;
      }
    } else if (id === 'drive') {
      this.drive(!this.driving);
    } else if (id === 'fast' || id === 'reverse') {
      if (id === 'fast') this.fast = !this.fast;
      else this.reversed = !this.reversed;
      const paused = !this.playing;
      this.drive(this.driving);
      if (paused) { this.playing = false; this.manualSettle = true; }
    }
  }

  singleStep() {
    this.endCrank();
    this.playing = false;
    this.stepTarget = null;
    if (this.fault === 'jam') return;
    if (this.motor && !this.switchClosed) {
      this.switchClosed = true;
      return; // pause at first contact before applying any torque
    }
    if (this.motor && !this.omega && (this.fault === 'open' || this.connection === 0)) return;
    if (!this.motor && !this.driving) {
      this.drive(true);
      this.playing = false;
      this.manualSettle = this.load === 'meter';
      return;
    }
    const dir = this.motor || this.reversed ? 1 : -1;
    const phase = normalized(this.theta * dir);
    const next = (this.motor ? STEP_ANGLES : AC_ANGLES).find(a => a * DEG > phase + 1e-6);
    this.stepTarget = this.theta + dir * ((next ?? 360) * DEG - phase);
    this.playing = true;
  }

  tick(realDt: number): boolean {
    const dt = Math.min(realDt, 0.05);
    const target = +this.switchClosed;
    const travel = target - this.switchAnim;
    if (travel !== 0) this.switchAnim += Math.sign(travel) * Math.min(Math.abs(travel), dt * 7);
    if (!this.playing) {
      const settling = !this.omega || !this.conducting || !!travel || this.manualSettle;
      if(this.load === 'meter' && settling) {
        const moved = this.advanceMeter(dt);
        if (!this.meter.settling) this.manualSettle=false;
        return moved || travel!==0;
      }
      return travel!==0;
    }
    if (this.handCranking) {
      this.stillSeconds += dt;
      const needleMoved=this.advanceMeter(dt);
      // A held, motionless handle no longer generates voltage. No extrapolation
      // of theta while waiting for input, and no free-running frames at rest.
      if (!this.omega || this.stillSeconds <= 0.05) return needleMoved || travel !== 0;
      this.omega = this.stillSeconds >= 0.12 ? 0 : this.omega * Math.exp(-dt / 0.025);
      return true;
    }
    this.accum += dt * this.simSpeed;
    let moved = travel !== 0;
    while (this.accum >= H) {
      this.accum -= H;
      if (this.motor && this.fault !== 'jam') {
        // Dry bearing friction gives a finite run-down after opening the knife.
        this.omega = Math.max(0, this.omega + H * (22 * this.torque - 2.55 * this.omega - 0.68));
      }
      if (this.omega === 0) {
        // Do not accumulate the knife's travel as deferred rotor motion.
        this.accum = 0;
        if (!travel) {
          this.playing = false;
          this.stepTarget = null;
        }
        break;
      }
      this.theta += H * this.omega;
      this.advanceMeter(H);
      moved = true;
      const end = this.stepTarget;
      if (end !== null && (this.theta - end) * this.omega >= 0) {
        this.theta = end;
        this.stepTarget = null;
        this.playing = false;
        this.accum = 0;
        break;
      }
    }
    return moved;
  }

  get caption(): string {
    if (this.fault === 'jam') {
      if (!this.motor) return '转轴被卡住，线圈没有转动，磁通量不变，不能发电。';
      return this.conducting ? '转轴被卡住。线圈中有电流、受力却不能转动，请断开开关。' : '转轴被卡住，无法转动。排除故障后再试。';
    }
    if (this.fault === 'open') {
      if (this.motor) return '绕组断路，闭合开关也没有电流，不能持续转动。';
      return '负载断路。摇动手柄仍有感应电动势，回路中没有电流。';
    }
    if (!this.motor) {
      if (!this.omega && !this.handCranking && this.load === 'led') return '两只 LED 反向并联。摇动手柄，观察哪只先亮，再反转手柄试试。';
      if (!this.omega && !this.handCranking && this.load === 'meter') return '电流计中央为零。慢慢摇动手柄，观察指针的偏转方向和回零过程。';
      if (!this.omega) return this.handCranking ? '绕转轴拖动红色手柄，改变方向，观察感应电流怎样变化。'
        : '拖动红色手柄绕轴转圈，或点「自动摇动」。切到「手柄」视角更方便操作。';
      if (!this.conducting) return '电路断开。线圈转动仍可产生交变电动势，外电路中没有电流。';
      if (!this.cos) return '线圈平面与磁场垂直，两边沿磁场运动，感应电动势和电流过零。';
      if (this.load === 'led') return !this.current ? '电动势尚未达到发光二极管的正向导通阈值，两灯均熄灭。'
        : this.current>0 ? '电流从 A 经开关进入右侧，绿灯正向导通，红灯反向截止。'
          : '电流从 B 进入左侧，红灯正向导通，绿灯反向截止。';
      if (this.load === 'meter') return this.current>0 ? '电流从黑接线柱流入，驱使表针向左偏转。惯性使指针稍有滞后。'
        : '电流从红接线柱流入，驱使表针向右偏转。惯性使指针稍有滞后。';
      if (Math.abs(this.cos) < 0.08) return '线圈平面接近与磁场垂直，感应电动势和电流接近零。';
      if (this.driving && this.fast) return '转速加倍，每秒交变次数和感应电动势的峰值也加倍。';
      return this.current > 0
        ? '电流沿 d → c → b → a 流动，从电刷 A 经过灯泡回到 B。'
        : '电流沿 a → b → c → d 流动。两只滑环始终各接一端，外电路电流随之反向。';
    }
    if (!this.switchClosed) {
      if (this.omega) return '电路断开，驱动力矩消失，转子靠惯性滑行，逐渐停下。';
      return this.connection === 0 ? '绝缘缝正对电刷，试着合闸，观察转子能否自行启动。'
        : '合闸后，电能转化为机械能。点「看换向」再单步，比较电刷与两个半环的接触。';
    }
    if (this.connection === 0) return this.omega
      ? '绝缘缝正对电刷，电流短暂中断，转子靠惯性越过平衡位置。'
      : '电刷压在绝缘缝上，线圈没有电流。点「轻推转子」帮助它启动。';
    if (this.switchAnim < 0.99) return '闸刀合拢，观察接通瞬间线圈两边的受力方向。';
    if (this.stage === 3) return '半环交换电刷，线圈中的电流反向。两边也交换了位置，力矩仍沿原方向。';
    return this.current > 0 ? '电刷 B 接半环 F，电流从 d 端流入，cd 边向上、ab 边向下。'
      : '电刷 B 接半环 E，电流从 a 端流入，ab 边向上、cd 边向下。';
  }
}
