import * as THREE from "three";
import { colourOf } from "../../world/people";
import { discard, glow, label } from "./labels";

/**
 * The people in a cavern, drawn: travellers (you and the others), and wisps
 * (emergents at work in the Mood).
 *
 * Like the rock, they're a few plain shapes with flat faces. A traveller is
 * a cloak, a head and a lantern. Nobody has a face, or a skin colour: only
 * the colour of their cloak, which comes from their name.
 */

const dim = (colour: number, by: number) => new THREE.Color(colour).multiplyScalar(by);

/** What the server says about a traveller, as far as drawing them goes. */
export interface Seen {
  name: string;
  known: boolean;
  x: number;
  z: number;
  facing: number;
  voice: boolean;
  speaking: boolean;
  seat: number;
}

export class Traveller {
  readonly group = new THREE.Group();
  /** Where they're drawn. Others glide towards where the server says they are; you are drawn where your keys put you. */
  x = 0;
  z = 0;

  private body = new THREE.Group();
  private ring: THREE.Mesh;
  private stride = 0;
  private turned = 0;
  private nameShown = "";
  private nameCard: THREE.Sprite | null = null;

  constructor(
    readonly colour: number,
    /** Yours carries the one real lantern light. The others' only glow, so a crowd doesn't cost a light each. */
    private readonly mine: boolean,
  ) {
    const cloth = new THREE.MeshLambertMaterial({ color: dim(colour, 0.62), flatShading: true });
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.52, 1.45, 6, 1), cloth);
    cloak.position.y = 0.72;
    const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 0), new THREE.MeshLambertMaterial({ color: dim(colour, 0.9), flatShading: true }));
    hood.position.y = 1.52;
    // The lantern, held out to one side.
    const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: false }));
    lamp.position.set(0.42, 0.95, 0.22);
    const halo = glow(0xffb866, mine ? 2.2 : 3.6, mine ? 0.55 : 0.5);
    halo.position.copy(lamp.position);
    this.body.add(cloak, hood, lamp, halo);
    if (mine) {
      const light = new THREE.PointLight(0xffd9b0, 95, 34, 1.4);
      light.position.set(0.3, 2.4, 0.3);
      this.body.add(light);
    }

    // A ring on the ground: faint when they're in the circle, bright and beating when they speak.
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 20), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0, side: THREE.DoubleSide, fog: false, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.06;
    this.group.add(this.body, this.ring);
  }

  /** Draw them where they are now. `moving` is how fast, from 0 to 1, for the bob of their walk. */
  update(seen: Seen, time: number, dt: number, moving: number) {
    if (seen.name !== this.nameShown) this.setName(seen.name, seen.known);
    this.stride += dt * 10 * moving;
    const seated = seen.seat >= 0;
    this.group.position.set(this.x, 0, this.z);
    this.body.position.y = seated ? -0.28 : Math.abs(Math.sin(this.stride)) * 0.09 * moving;
    this.body.rotation.z = Math.sin(this.stride) * 0.05 * moving;
    // Turn towards where they're heading, the short way round.
    const want = -seen.facing + Math.PI / 2;
    const off = ((want - this.turned + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    this.turned += off * Math.min(1, dt * 12);
    this.body.rotation.y = this.turned;

    const ring = this.ring.material as THREE.MeshBasicMaterial;
    ring.opacity = seen.speaking ? 0.6 + 0.3 * Math.sin(time * 14) : seen.voice ? 0.22 : 0;
    this.ring.scale.setScalar(seen.speaking ? 1.1 + 0.12 * Math.sin(time * 14) : 1);
  }

  dispose() {
    discard(this.group);
  }

  private setName(name: string, known: boolean) {
    if (this.nameCard) {
      this.group.remove(this.nameCard);
      discard(this.nameCard);
    }
    this.nameShown = name;
    // Somebody signed in to magenta is named plainly. A guest's name is only what they typed, so it's set in italics.
    this.nameCard = label(name, this.mine ? 0xffffff : colourOf(name), { size: 0.82, italic: !known, dim: !known });
    this.nameCard.position.y = 2.35;
    this.group.add(this.nameCard);
  }
}

/** An emergent at work in the Mood: a light that hangs by the fire, in the emergent's own colour, with what it's doing. */
export class Wisp {
  readonly group = new THREE.Group();
  private core: THREE.Mesh;
  private motes: THREE.Mesh[] = [];
  private card: THREE.Sprite | null = null;
  private doingShown = "";

  constructor(
    readonly emergent: string,
    private readonly slot: number,
    private readonly around: { x: number; z: number },
  ) {
    const colour = colourOf(emergent);
    const lit = new THREE.MeshBasicMaterial({ color: colour, fog: false });
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 0), lit);
    this.group.add(this.core, glow(colour, 4.2, 0.6));
    for (let i = 0; i < 3; i++) {
      const mote = new THREE.Mesh(new THREE.TetrahedronGeometry(0.11, 0), lit);
      this.motes.push(mote);
      this.group.add(mote);
    }
    this.group.add(new THREE.PointLight(colour, 34, 16, 1.6));
  }

  update(doing: string, time: number) {
    if (doing !== this.doingShown) {
      if (this.card) {
        this.group.remove(this.card);
        discard(this.card);
      }
      this.doingShown = doing;
      this.card = label(`${this.emergent} · ${doing}`, colourOf(this.emergent), { size: 0.8 });
      this.card.position.y = 1.15;
      this.group.add(this.card);
    }
    const turn = this.slot * 2.1 + time * 0.22;
    this.group.position.set(this.around.x + Math.cos(turn) * 4.3, 2.3 + 0.3 * Math.sin(time * 1.7 + this.slot), this.around.z + Math.sin(turn) * 4.3);
    this.core.rotation.set(time * 1.1, time * 1.6, 0);
    this.motes.forEach((mote, i) => {
      const round = time * 2.6 + (i * Math.PI * 2) / 3;
      mote.position.set(Math.cos(round) * 0.78, Math.sin(round * 1.3) * 0.3, Math.sin(round) * 0.78);
      mote.rotation.set(round, round * 0.7, 0);
    });
  }

  dispose() {
    discard(this.group);
  }
}
