// Tests load the same experiment factories as the browser, including the
// delivered compressed geometry. Only DOM and audio output are stubbed.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import * as T from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const vite = await createServer({server:{middlewareMode:true, hmr:false, ws:false},appType:'custom'});
const near = (a,b,tol=1e-7) => assert.ok(Math.abs(a-b) <= tol, a + ' ≠ ' + b);
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'meshopt.decoder':MeshoptDecoder});

// A swapped load shares the dynamic-light exclusion tag but not the shaft.
const shaft = n => ['moving_coil','moving_collector','moving_crank'].includes(n);
async function mount(id, factory) {
  const module = await vite.ssrLoadModule('/src/experiments/' + id + '/index.ts');
  const exp = module[factory]();
  const doc = await io.read('public/models/' + id + '.glb');
  const nodes = doc.getRoot().listNodes();
  const model = new T.Group();
  function restore(node) {
    const o = node.getMesh() ? new T.Mesh(new T.BufferGeometry(), new T.MeshStandardMaterial()) : new T.Group();
    o.name = node.getName();
    o.position.fromArray(node.getTranslation());
    o.scale.fromArray(node.getScale());
    o.quaternion.fromArray(node.getRotation());
    for (const child of node.listChildren()) o.add(restore(child));
    return o;
  }
  for (const node of doc.getRoot().listScenes()[0].listChildren()) model.add(restore(node));
  for (const group of model.children.filter(o=>shaft(o.name))) {
    near(group.position.x, -0.042);
    near(group.position.y, 0.054);
    near(group.position.z, -0.010);
  }
  // Joined copper tracks remain independent surfaces. Verify their slots,
  // contact areas and the clearance of the opposite brush in the final GLB.
  function points(name) {
    const node = nodes.find(n=>n.getName() === name);
    const matrix = new T.Matrix4().fromArray(node.getWorldMatrix());
    const position = node.getMesh().listPrimitives()[0].getAttribute('POSITION');
    const pts = [];
    for (let i=0;i<position.getCount();i++) {
      const p = new T.Vector3().fromArray(position.getElement(i,[])).applyMatrix4(matrix).multiplyScalar(1000);
      pts.push({x:p.x+42,y:p.y-54,z:p.z,r:Math.hypot(p.x+42,p.y-54)});
    }
    return pts;
  }
  const tracks = points('track_e'), tips = points('brush_a');
  const dc = id === 'dc-motor';
  if (dc) near(Math.min(...tracks.map(p=>Math.abs(p.x))),1.2,0.01);
  else near(Math.min(...tracks.map(p=>Math.abs(p.z-36.9))),1.25,0.01);
  for (const s of [-1,1]) {
    const side = tips.filter(p=>s*p.x>0);
    const z = dc ? 36.5 : 36.9-s*4;
    near(Math.min(...side.map(p=>Math.abs(p.x))),9.5,0.01);
    near(Math.min(...side.map(p=>p.z)),z-1.9,0.01);
    near(Math.max(...side.map(p=>p.z)),z+1.9,0.01);
    const rim = tracks.filter(p=>s*p.x>9.48);
    assert.ok(rim.some(p=>p.z<z-1.9) && rim.some(p=>p.z>z+1.9));
  }
  const noop=()=>{};
  let handle;
  await exp.mount({
    scene:new T.Scene(), loadGltf:async()=>model, disposeGltf:noop, setLabels:noop,
    registerFadeBuckets:noop, useClassroomStudio:noop, requestRender:noop, setSwitchHitbox:noop,
    setDragHandle:spec=>{handle=spec}, setPickableMeshes:noop, invalidateShadows:noop,
  });
  for (const name of ['track_e','collector_core','collector_cap','brush_arms','brush_a']) {
    const {material}=model.getObjectByName(name);
    assert.ok(material.transparent && material.opacity > 0 && material.opacity < 1);
    assert.equal(material.depthWrite,false);
  }
  assert.equal(model.getObjectByName('collector_pins').material.opacity,1);
  if (dc) assert.equal(handle,null);
  else {
    const grip = points('crank_grip');
    near(Math.max(...grip.map(p=>p.x)) + Math.min(...grip.map(p=>p.x)),42,0.02);
    near(Math.max(...grip.map(p=>p.z)) + Math.min(...grip.map(p=>p.z)),-132.75,0.02);
    assert.equal(handle.componentId,'crank');
  }
  return {exp, p:exp.getDebugApi().physics, model,handle};
}

function untilPause(exp, p) {
  for (let i=0; i < 3200 && (p.playing || p.switchAnim !== +p.switchClosed);i++) exp.updatePhysics(1/60);
  assert.equal(p.playing,false,'single step or run-down failed to settle');
  assert.equal(p.switchAnim,+p.switchClosed);
}

function diagramNode() {
  const children = new Map();
  return {
    style:{}, data:{},
    querySelector(id) {
      if (!children.has(id)) children.set(id,diagramNode());
      return children.get(id);
    },
    setAttribute(k,v) {this.data[k]=v;},
  };
}
const view = {showCurrent:true,showMagnet:true,morphValue:0};
function checkView(exp,p,model) {
  exp.syncVisuals(0,view);
  for (const child of model.children) {
    if (shaft(child.name)) near(child.rotation.z,p.theta);
    if (child.name === 'shared_brushes') near(child.rotation.z,0);
  }
  const svg = diagramNode();
  exp.syncDiagram(svg);
  const label = svg.querySelector('[data-status]').textContent;
  if (!p.current) assert.match(label,/无电流/);
  else assert.ok(label.endsWith(p.current>0?'d → c → b → a':'a → b → c → d'));
  const overlay = exp.overlay;
  assert.equal(overlay.coil.visible,!!p.current);
  assert.equal(overlay.feeds.visible,!!p.current);
  near(model.getObjectByName('switch_lever').rotation.z,(1-p.switchAnim)*0.68);
  if (!p.motor) {
    const range = Math.max(1,Math.ceil(Math.abs(p.omega / (2 * Math.PI)) - 1e-6));
    near(Number(svg.querySelector('[data-dot]').data.cy),93-48*p.emf/range);
    near(exp.glow.intensity,0.00135*p.brightness);
  }
  if (p.current) {
    near(overlay.coil.rotation.z,p.theta);
    near(overlay.feeds.rotation.z,p.theta);
    assert.equal(Math.sign(overlay.feeds.instanceMatrix.array[4]),-Math.sign(p.current));
    assert.equal(Math.sign(overlay.brushes.instanceMatrix.array[4]),-Math.sign(p.brushCurrent));
    // Find an actual chevron on d→c, away from the rounded corners.
    let found = false;
    for (let i=0;i<overlay.coil.count;i++) {
      const m = new T.Matrix4();
      overlay.coil.getMatrixAt(i,m);
      if (Math.abs(m.elements[12]-0.018)<0.00005 && Math.abs(m.elements[14])<0.014) {
        assert.equal(Math.sign(m.elements[6]),-Math.sign(p.current));
        found = true;
      }
    }
    assert.ok(found,'missing cd current chevron');
    if (p.motor) {
      const force = svg.querySelector('[data-cd]').querySelector('[data-force]');
      assert.equal(force.data.transform,p.current > 0 ? '' : 'scale(1 -1)');
      assert.equal(Math.sign(overlay.forces[4]-overlay.forces[1]),Math.sign(p.current));
      assert.equal(Math.sign(overlay.forces[10]-overlay.forces[7]),-Math.sign(p.current));
    } else {
      near(overlay.forces[4]-overlay.forces[1],p.cos*Math.sign(p.omega)*0.016);
    }
  }
  exp.syncVisuals(0,{...view,morphValue:1});
  const shader = overlay.wire.instanceMatrix.array;
  assert.ok(shader.every(Number.isFinite));
}

function crankTest(exp,p,model,handle) {
  // Simulate the same projected points from both the front and rear cameras.
  // Verify a continuous pointer gesture including the ±π branch cut.
  const point = a => new T.Vector3(-0.042+0.021*Math.cos(a),0.054+0.021*Math.sin(a),-0.066375);
  const delta = Math.PI / 40;
  for (const id of ['overview','crank']) {
    const origin = new T.Vector3(...exp.meta.cameraPresets.find(c=>c.id===id).pos);
    const ray = a => new T.Ray(origin,point(a).sub(origin).normalize());
    exp.reset();
    exp.setSpeed(0.05);
    exp.triggerAction('drive');
    handle.onStart(ray(0),0);
    assert.equal(p.handCranking,true);
    assert.equal(p.driving,false);
    for(let i=1;i<=160;i++) {
      handle.onMove(ray(i*delta),i*25);
      exp.updatePhysics(0.025);
      exp.syncVisuals(0.025,view);
      near(p.theta,i*delta);
      near(p.omega,Math.PI);
      near(p.emf,-0.5*Math.cos(i*delta));
      near(p.current,p.emf);
      near(handle.hitbox.position.distanceTo(point(i*delta)),0);
      if (i%10===0) checkView(exp,p,model);
    }
    handle.onMove(ray(-delta),4025);
    near(p.omega,-Math.PI); assert.ok(p.current>0);
    exp.toggleSwitch();
    handle.onMove(ray(-2*delta),4050);
    near(p.current,0); assert.ok(p.emf>0);
    const theta=p.theta;
    for(let i=0;i<6;i++) exp.updatePhysics(0.025);
    near(p.omega,0); near(p.theta,theta);
    assert.equal(exp.updatePhysics(0.025),false);
    handle.onMove(ray(-3*delta),4210);
    assert.ok(p.emf>0);
    handle.onEnd();
    near(p.omega,0); near(p.current,0);
    assert.equal(p.handCranking,false);
    assert.equal(p.playing,false);

    // Fast hand movements keep the dot in the plot and clamp lamp luminance.
    exp.reset();
    handle.onStart(ray(0),5000);
    handle.onMove(ray(delta),5006);
    assert.ok(Math.abs(p.emf)>1); near(p.brightness,1);
    checkView(exp,p,model);
    exp.togglePlay();
    const omega=p.omega;
    handle.onMove(ray(2*delta),5012);
    handle.onEnd();
    exp.updatePhysics(0.05);
    near(p.theta,delta); near(p.omega,omega);
    exp.triggerAction('drive');
    assert.equal(p.driving,true);
    near(p.omega,-Math.PI);
    exp.setFault('jam');
    handle.onStart(ray(delta),5020);
    handle.onMove(ray(0),5050);
    near(p.theta,delta); near(p.omega,0);
    assert.equal(p.handCranking,false);
    exp.reset();
    handle.onStart(ray(0),5100);
    handle.onMove(ray(delta),5125);
    exp.reset();
    handle.onMove(ray(2*delta),5150);
    handle.onEnd();
    near(p.theta,0); near(p.omega,0);
  }
}

try {
  for (const [id,factory] of [['dc-motor','createDcMotorExperiment'],['ac-generator','createAcGeneratorExperiment']]) {
    const {exp,p,model,handle}=await mount(id,factory);
    checkView(exp,p,model);
    assert.equal(exp.updatePhysics(0.05),false);
    for (const speed of [1,0.2,0.1,0.05]) {
      exp.reset();
      exp.setSpeed(speed);
      const phases = p.motor ? [0,80,90,100,180,260,270,280,0] : [0,270,180,90,0];
      const stages = p.motor ? [0,1,2,3,0,1,2,3,0] : [0,1,2,3,0];
      for (const [i,angle] of phases.entries()) {
        exp.triggerSingleStep();
        untilPause(exp,p);
        assert.equal(p.degrees,angle);
        assert.equal(p.stage,stages[i]);
        checkView(exp,p,model);
        const snap = p.theta;
        exp.updatePhysics(0.05);
        assert.equal(p.theta,snap);
      }
    }
    exp.reset();
    if (p.motor) {
      exp.toggleSwitch();
      let changes = 0, last = 1, dead = false;
      for (let i=0;i<10*240;i++) {
        exp.updatePhysics(1/240);
        assert.ok(p.torque>=0 && p.brushCurrent>=0,'motor reversed');
        if (!p.connection) {dead=true; near(p.current,0);}
        else if (last !== p.connection) {
          assert.equal(dead,true,'no break before make');
          dead=false;
          last=p.connection;
          changes++;
        }
      }
      assert.ok(changes>=8);
      exp.toggleSwitch();
      near(p.current,0);
      untilPause(exp,p);
      assert.equal(exp.updatePhysics(1/60),false);
      exp.triggerAction('neutral');
      exp.toggleSwitch();
      untilPause(exp,p);
      near(p.omega,0); near(p.current,0);
      exp.triggerAction('push');
      for(let i=0;i<120;i++) exp.updatePhysics(1/60);
      assert.ok(p.theta>2*Math.PI);
      exp.triggerAction('commutate');
      assert.equal(p.degrees,80);
      assert.equal(p.playing,false);
    } else {
      crankTest(exp,p,model,handle);
      exp.triggerAction('drive');
      near(p.emf,0.5);
      exp.toggleSwitch();
      near(p.current,0); near(p.brightness,0); near(p.emf,0.5);
      exp.triggerAction('reverse'); near(p.emf,-0.5);
      exp.triggerAction('fast'); near(p.emf,-1);
      exp.toggleSwitch();
      for (let i=0;i<120;i++) exp.updatePhysics(1/60);
      near(p.current,-1,0.0001); near(p.brightness,1,0.0001);
      assert.ok(p.torque*p.omega<=0,'Lenz sign');
      exp.triggerAction('drive'); near(p.omega,0); near(p.current,0);
      assert.equal(exp.updatePhysics(1/60),false);
    }
    for (const fault of ['open','jam','normal']) {
      exp.reset();
      exp.setFault(fault);
      exp.togglePlay();
      for(let i=0;i<90;i++) exp.updatePhysics(1/60);
      if (fault==='open') {
        near(p.current,0); near(p.brightness,0);
        if (!p.motor) assert.ok(Math.abs(p.omega)>0);
      } else if (fault==='jam') near(p.omega,0);
      else assert.ok(Math.abs(p.omega)>0);
      assert.equal(exp.getTelemetry().faultId,fault);
      checkView(exp,p,model);
    }
    exp.dispose();
    console.log(id + ' OK: decoded clearances, rigid motion, steps at 4 speeds, SVG/3D directions, faults, rest');
  }
} finally {
  await vite.close();
}
