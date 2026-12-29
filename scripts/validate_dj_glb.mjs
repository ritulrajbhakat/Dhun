import fs from 'node:fs';
import path from 'node:path';

const target = path.resolve(process.argv[2] || 'public/assets/dj_dhun_stylized.glb');
if (!fs.existsSync(target)) {
  console.error(`GLB not found: ${target}`);
  process.exit(1);
}

const buf = fs.readFileSync(target);
const magic = buf.readUInt32LE(0);
const version = buf.readUInt32LE(4);
const length = buf.readUInt32LE(8);
if (magic !== 0x46546c67 || version !== 2) {
  console.error(`Invalid GLB header: magic=0x${magic.toString(16)} version=${version}`);
  process.exit(1);
}

const jsonLen = buf.readUInt32LE(12);
const jsonType = buf.readUInt32LE(16);
if (jsonType !== 0x4e4f534a) {
  console.error(`Unexpected first chunk type: 0x${jsonType.toString(16)}`);
  process.exit(1);
}
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

const sizeMb = length / (1024 * 1024);
const nodeNames = new Set((gltf.nodes || []).map((n) => n.name).filter(Boolean));
const requiredBones = [
  'Spine', 'Chest', 'Neck', 'Head',
  'Shoulder_R', 'Forearm_R', 'Hand_R',
  'Shoulder_L', 'Forearm_L', 'Hand_L',
];
const missingBones = requiredBones.filter((b) => !nodeNames.has(b));

let totalTris = 0;
let primCount = 0;
const morphTargets = new Set();
for (const m of gltf.meshes || []) {
  const names = m.extras?.targetNames || [];
  names.forEach((t) => morphTargets.add(t));
  for (const p of m.primitives || []) {
    primCount++;
    if (typeof p.indices === 'number' && gltf.accessors?.[p.indices]) {
      totalTris += Math.floor(gltf.accessors[p.indices].count / 3);
    } else if (typeof p.attributes?.POSITION === 'number' && gltf.accessors?.[p.attributes.POSITION]) {
      totalTris += Math.floor(gltf.accessors[p.attributes.POSITION].count / 3);
    }
    for (const t of p.targets || []) {
      if (t.extras?.name) morphTargets.add(t.extras.name);
    }
  }
}

const matCount = (gltf.materials || []).length;
const report = {
  file: target,
  sizeBytes: length,
  sizeMb: Number(sizeMb.toFixed(2)),
  materials: matCount,
  primitives: primCount,
  triangles: totalTris,
  nodeCount: (gltf.nodes || []).length,
  missingRequiredBones: missingBones,
  hasClavicles: nodeNames.has('Clavicle_R') && nodeNames.has('Clavicle_L'),
  hasEyeBones: nodeNames.has('Eye_L') && nodeNames.has('Eye_R'),
  morphTargets: [...morphTargets],
  withinBudget: sizeMb <= 4.5 && totalTris <= 32000 && matCount <= 8 && missingBones.length === 0,
};

console.log(JSON.stringify(report, null, 2));
if (missingBones.length > 0) process.exit(2);
