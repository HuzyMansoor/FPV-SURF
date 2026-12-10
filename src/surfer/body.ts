import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Object3D,
  type Scene,
} from 'three';
import { boardConfig, onConfigChange } from '../config';
import { createAsset, registerAsset } from '../core/assets';
import { createBoardMesh } from './boardMesh';
import { boardDims } from './boardPhysics';
import { deckY, type Pose } from './pose';

registerAsset('board', createBoardMesh);

const UPPER_ARM = 0.29;
const FOREARM = 0.28;
const THIGH = 0.44;
const SHIN = 0.44;
const LIMB_R = 0.055;

const Y = new Vector3(0, 1, 0);
/** First person: hide body parts whose surface comes closer than this to the eye (m). */
const FP_CLEAR = 0.14;

/**
 * First-person body rig (spec §5.2): procedural placeholder, posed every frame
 * from the surfer's pose. Arms and legs are two-bone IK chains; limbs are
 * capsules between joints. In first person the head is hidden (the camera
 * is in it); everything below the eyes stays visible: arms paddling, board
 * nose, feet on the deck.
 */
/** What the visual reads: the live surfer, or a replay frame. */
export interface SurferView {
  readonly body: { readonly prevPos: Vector3; readonly pos: Vector3; readonly prevQuat: Quaternion; readonly quat: Quaternion };
  readonly loose: { readonly prevPos: Vector3; readonly pos: Vector3; readonly prevQuat: Quaternion; readonly quat: Quaternion };
  readonly pose: Pose;
  readonly onBoard: boolean;
  readonly poseParams: { readonly stance: number };
}

export class SurferVisual {
  readonly root = new Group();
  private readonly boardRoot = new Group();
  private board: Object3D;
  private readonly bodyRoot = new Group();
  private readonly wetsuit = new MeshStandardMaterial({ roughness: 0.75 });
  private readonly skin = new MeshStandardMaterial({ roughness: 0.6 });
  private readonly torso: Mesh;
  private readonly head: Mesh;
  private readonly neck: Mesh;
  private readonly limbs: Mesh[] = [];
  /** Joint endpoints of each limb this frame (local), for first-person clearance. */
  private readonly limbEnds: Array<[Vector3, Vector3]> = [];
  private readonly hands: Mesh[] = [];
  private readonly feet: Mesh[] = [];
  private readonly leash: Line;
  private readonly leashPts = new Float32Array(3 * 9);
  private readonly joint = new Vector3();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly q = new Quaternion();
  private readonly pos = new Vector3();
  private readonly quat = new Quaternion();

  constructor(scene: Scene) {
    this.board = createAsset('board');
    this.boardRoot.add(this.board);
    this.root.add(this.boardRoot, this.bodyRoot);
    this.applyColors();
    this.torso = new Mesh(new CapsuleGeometry(0.15, 0.3, 6, 12), this.wetsuit);
    this.neck = new Mesh(new CapsuleGeometry(0.05, 0.08, 4, 8), this.skin);
    this.head = new Mesh(new SphereGeometry(0.11, 16, 12), this.skin);
    this.bodyRoot.add(this.torso, this.neck, this.head);
    // Limbs: l upper arm, l forearm, r upper arm, r forearm, l thigh, l shin, r thigh, r shin.
    const lens = [UPPER_ARM, FOREARM, UPPER_ARM, FOREARM, THIGH, SHIN, THIGH, SHIN];
    for (let i = 0; i < lens.length; i++) {
      const r = i >= 4 ? LIMB_R * 1.25 : LIMB_R;
      const m = new Mesh(new CapsuleGeometry(r, lens[i]!, 4, 10), this.wetsuit);
      this.limbs.push(m);
      this.limbEnds.push([new Vector3(), new Vector3()]);
      this.bodyRoot.add(m);
    }
    for (let i = 0; i < 2; i++) {
      const h = new Mesh(new BoxGeometry(0.08, 0.03, 0.17), this.skin);
      const f = new Mesh(new BoxGeometry(0.1, 0.07, 0.26), this.wetsuit);
      this.hands.push(h);
      this.feet.push(f);
      this.bodyRoot.add(h, f);
    }
    const lg = new BufferGeometry();
    lg.setAttribute('position', new BufferAttribute(this.leashPts, 3));
    this.leash = new Line(lg, new LineBasicMaterial({ color: 0x111111 }));
    this.leash.frustumCulled = false;
    this.root.add(this.leash);
    scene.add(this.root);
    onConfigChange(boardConfig, (key) => {
      if (key === 'wetsuitColor' || key === 'skinColor') this.applyColors();
      else this.rebuildBoard();
    });
  }

  private applyColors(): void {
    const b = boardConfig.values;
    this.wetsuit.color.set(b.wetsuitColor);
    this.skin.color.set(b.skinColor);
  }

  private rebuildBoard(): void {
    this.boardRoot.remove(this.board);
    this.board = createAsset('board');
    this.boardRoot.add(this.board);
    this.applyColors();
  }

  /** Per rendered frame, after the sim (or with a replay frame). */
  update(s: SurferView, alpha: number, firstPerson: boolean): void {
    const b = s.body;
    this.pos.lerpVectors(b.prevPos, b.pos, alpha);
    this.quat.slerpQuaternions(b.prevQuat, b.quat, alpha);
    // First person: the camera is in the head, and the chest is right under
    // it; drawing either fills the view. Forearms, legs and feet stay.
    this.head.visible = this.neck.visible = this.torso.visible = !firstPerson;
    if (s.onBoard) {
      // Board and body share the board frame.
      this.boardRoot.position.copy(this.pos);
      this.boardRoot.quaternion.copy(this.quat);
      this.bodyRoot.position.copy(this.pos);
      this.bodyRoot.quaternion.copy(this.quat);
    } else {
      const l = s.loose;
      this.boardRoot.position.lerpVectors(l.prevPos, l.pos, alpha);
      this.boardRoot.quaternion.slerpQuaternions(l.prevQuat, l.quat, alpha);
      this.bodyRoot.position.copy(this.pos);
      this.bodyRoot.quaternion.copy(this.quat);
    }
    this.pose(s.pose, s.onBoard, s.poseParams.stance);
    for (let i = 0; i < this.limbs.length; i++) {
      const [a, b2] = this.limbEnds[i]!;
      const r = i >= 4 ? LIMB_R * 1.25 : LIMB_R;
      // Upper arms start just under the eyes: like most first-person games,
      // show forearms and hands only.
      const upperArm = i === 0 || i === 2;
      this.limbs[i]!.visible = !firstPerson || (!upperArm && segmentDistance(s.pose.eye, a, b2) - r > FP_CLEAR);
    }
    this.updateLeash(s);
  }

  private pose(p: Pose, onBoard: boolean, stance: number): void {
    // Torso between pelvis and chest; neck and head.
    this.segment(this.torso, p.pelvis, p.chest, 0.3);
    this.segment(this.neck, p.chest, p.head, 0.18);
    this.head.position.copy(p.head);
    // Arms.
    const side = (i: number): number => (i === 0 ? -1 : 1);
    for (let i = 0; i < 2; i++) {
      const sh = i === 0 ? p.lShoulder : p.rShoulder;
      const hand = i === 0 ? p.lHand : p.rHand;
      const pole = this.tmp2.copy(p.elbowPole).add(this.tmp.set(side(i) * 0.6, 0, 0));
      const end = this.ik(sh, hand, UPPER_ARM, FOREARM, pole);
      this.limb(i * 2, sh, this.joint, UPPER_ARM);
      this.limb(i * 2 + 1, this.joint, end, FOREARM);
      const h = this.hands[i]!;
      h.position.copy(end);
      h.quaternion.copy(this.limbs[i * 2 + 1]!.quaternion).multiply(this.q.setFromAxisAngle(this.tmp.set(1, 0, 0), Math.PI / 2));
    }
    // Legs.
    for (let i = 0; i < 2; i++) {
      const hip = i === 0 ? p.lHip : p.rHip;
      const foot = i === 0 ? p.lFoot : p.rFoot;
      const pole = this.tmp2.copy(p.kneePole);
      const end = this.ik(hip, foot, THIGH, SHIN, pole);
      this.limb(4 + i * 2, hip, this.joint, THIGH);
      this.limb(5 + i * 2, this.joint, end, SHIN);
      const f = this.feet[i]!;
      f.position.copy(end);
      if (onBoard && Math.abs(end.y - deckY()) < 0.12) {
        // Standing: feet across the stringer, toes to the toe-side rail.
        f.quaternion.setFromAxisAngle(Y, Math.PI / 2 * stance);
        f.position.y = deckY() + 0.035;
      } else {
        f.quaternion.copy(this.limbs[5 + i * 2]!.quaternion).multiply(this.q.setFromAxisAngle(this.tmp.set(1, 0, 0), Math.PI / 2));
      }
    }
  }

  /** Two-bone IK: fills `this.joint` (elbow/knee) and returns the reachable end point. */
  private ik(root: Vector3, target: Vector3, l1: number, l2: number, pole: Vector3): Vector3 {
    const dir = this.tmp.subVectors(target, root);
    let d = dir.length();
    if (d < 1e-5) dir.set(0, -1, 0), (d = 1e-5);
    dir.multiplyScalar(1 / d);
    d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    const pp = pole.addScaledVector(dir, -pole.dot(dir));
    if (pp.lengthSq() < 1e-8) pp.set(1, 0, 0).addScaledVector(dir, -dir.x);
    pp.normalize();
    this.joint.copy(root).addScaledVector(dir, a).addScaledVector(pp, h);
    return endPoint.copy(root).addScaledVector(dir, d);
  }

  private limb(i: number, a: Vector3, b: Vector3, len: number): void {
    const ends = this.limbEnds[i]!;
    ends[0].copy(a);
    ends[1].copy(b);
    this.segment(this.limbs[i]!, a, b, len);
  }

  /** Place a capsule (built along +y with length `len`) between a and b. */
  private segment(m: Mesh, a: Vector3, b: Vector3, len: number): void {
    const d = this.tmp.subVectors(b, a);
    const dist = d.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    if (dist > 1e-6) m.quaternion.setFromUnitVectors(Y, d.multiplyScalar(1 / dist));
    m.scale.set(1, Math.max(dist / len, 0.3), 1);
  }

  /** Leash from the tail plug to the back ankle, sagging into the water. */
  private updateLeash(s: SurferView): void {
    const { length } = boardDims();
    const plug = this.tmp.set(0, deckY(), length / 2 - 0.06);
    this.boardRoot.localToWorld(plug);
    const stance = s.poseParams.stance;
    const ankle = this.tmp2.copy(stance > 0 ? s.pose.rFoot : s.pose.lFoot);
    this.bodyRoot.localToWorld(ankle);
    const n = this.leashPts.length / 3;
    const sag = 0.25 + 0.5 * Math.max(0, 1 - plug.distanceTo(ankle) / 1.8);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      this.leashPts[i * 3] = plug.x + (ankle.x - plug.x) * u;
      this.leashPts[i * 3 + 1] = plug.y + (ankle.y - plug.y) * u - sag * 4 * u * (1 - u);
      this.leashPts[i * 3 + 2] = plug.z + (ankle.z - plug.z) * u;
    }
    const attr = this.leash.geometry.getAttribute('position');
    attr.needsUpdate = true;
    this.leash.geometry.computeBoundingSphere();
  }

  /** Interpolated world eye position and board/body orientation for the camera rigs. */
  get renderPos(): Vector3 {
    return this.pos;
  }

  get renderQuat(): Quaternion {
    return this.quat;
  }

  /** Eye in world space for this frame. */
  eyeWorld(s: SurferView, out: Vector3): Vector3 {
    return out.copy(s.pose.eye).applyQuaternion(this.quat).add(this.pos);
  }
}

const endPoint = new Vector3();
const segTmp = new Vector3();
const segTmp2 = new Vector3();

/** Distance from point p to segment ab. */
function segmentDistance(p: Vector3, a: Vector3, b: Vector3): number {
  const ab = segTmp.subVectors(b, a);
  const l2 = ab.lengthSq();
  const t = l2 > 1e-10 ? Math.min(Math.max(segTmp2.subVectors(p, a).dot(ab) / l2, 0), 1) : 0;
  return segTmp2.copy(a).addScaledVector(ab, t).distanceTo(p);
}
