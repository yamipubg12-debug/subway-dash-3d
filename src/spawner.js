import * as THREE from 'three';
import { LANES, PHYSICS } from './config.js';
import {
  createCoinInstancedMesh,
  createHighBarrierMesh,
  createLowBarrierMesh,
  createPowerupMesh,
  createTrainMesh,
} from './entities.js';

const SPAWN_HORIZON_Z = -185;
const DESPAWN_Z = 22;
const MOVING_TRAIN_ACTIVATE_Z = -80;
const MOVING_TRAIN_EXTRA_SPEED = 14;
const MAX_COINS = 256;

function shuffleLanes() {
  const lanes = [0, 1, 2];
  for (let i = lanes.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = lanes[i];
    lanes[i] = lanes[j];
    lanes[j] = tmp;
  }
  return lanes;
}

export class TrackSpawner {
  constructor(scene, textures) {
    this.scene = scene;
    this.textures = textures;
    this.obstacles = [];
    this.coins = [];
    this.powerups = [];
    this.nextChunkZ = -34;
    this.chunksSpawned = 0;
    this.powerupCooldown = 3;
    this.skyCoinZ = -42;
    this._wasJetpack = false;
    this._lastSkyLane = 1;
    this.elapsedTime = 0;

    // Single InstancedMesh for ALL coins (1 draw call, Curved-World enabled!)
    this.coinInstancedMesh = createCoinInstancedMesh(this.textures, MAX_COINS);
    this.coinInstancedMesh.count = 0;
    this.coinInstancedMesh.frustumCulled = false;
    this.scene.add(this.coinInstancedMesh);

    // Pre-allocated scratch objects (zero per-frame allocations!)
    this._coinMat4 = new THREE.Matrix4();
    this._coinPos = new THREE.Vector3();
    this._coinQuat = new THREE.Quaternion();
    this._coinScale = new THREE.Vector3(1, 1, 1);
    this._coinAxisY = new THREE.Vector3(0, 1, 0);
  }

  _removeMesh(mesh) {
    if (!mesh) return;
    this.scene.remove(mesh);
    if (typeof mesh.userData?.dispose === 'function') {
      mesh.userData.dispose();
    }
  }

  removeCoinAt(index) {
    if (index < 0 || index >= this.coins.length) return;
    this.coins.splice(index, 1);
  }

  syncCoinInstances() {
    const count = Math.min(this.coins.length, MAX_COINS);
    for (let i = 0; i < count; i++) {
      const c = this.coins[i];
      this._coinPos.set(c.x, c.y, c.z);
      this._coinQuat.setFromAxisAngle(this._coinAxisY, c.rotY);
      this._coinMat4.compose(this._coinPos, this._coinQuat, this._coinScale);
      this.coinInstancedMesh.setMatrixAt(i, this._coinMat4);
    }
    this.coinInstancedMesh.count = count;
    this.coinInstancedMesh.instanceMatrix.needsUpdate = true;
  }

  removePowerupAt(index) {
    const p = this.powerups[index];
    if (!p) return;
    this._removeMesh(p.mesh);
    this.powerups.splice(index, 1);
  }

  clearSkyCoins() {
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      if (c.isSky && c.z < -8) {
        this.removeCoinAt(i);
      }
    }
    this.syncCoinInstances();
  }

  reset() {
    for (const o of this.obstacles) this._removeMesh(o.mesh);
    for (const p of this.powerups) this._removeMesh(p.mesh);
    this.obstacles = [];
    this.coins = [];
    this.powerups = [];
    this.syncCoinInstances();
    this.nextChunkZ = -34;
    this.chunksSpawned = 0;
    this.powerupCooldown = 2;
    this.skyCoinZ = -42;
    this._wasJetpack = false;
    this._lastSkyLane = 1;
    this.elapsedTime = 0;
  }

  update(dt, speed, nightFactor, isJetpack) {
    this.elapsedTime += dt;

    // Advance all active world entities toward player (+Z)
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      o.prevZ = o.z;

      // Activate oncoming train speed only once inside telegraphing horizon so it never overtakes 3 chunks ahead
      if (o.isMoving && !o.movingActive && o.z >= MOVING_TRAIN_ACTIVATE_Z) {
        o.movingActive = true;
      }

      // Runtime anti-collision safeguard: brake moving train if any obstacle sits directly ahead in its lane
      if (o.isMoving && o.movingActive && o.extraSpeed > 0) {
        const myFront = o.z + o.halfLen;
        for (let j = 0; j < this.obstacles.length; j++) {
          if (j === i) continue;
          const other = this.obstacles[j];
          if (other.lane !== o.lane) continue;
          const otherBack = other.z - other.halfLen;
          if (otherBack >= myFront - 2 && otherBack - myFront < 3.0) {
            o.extraSpeed = 0;
            o.isMoving = false;
            o.movingActive = false;
            break;
          }
        }
      }

      const moveSpeed = o.isMoving && o.movingActive ? speed + o.extraSpeed : speed;
      o.z += moveSpeed * dt;
      o.mesh.position.z = o.z;

      // Brighten train headlights dynamically at night
      if (o.beamMat) {
        const baseOp = o.beamIsMoving ? 0.24 : 0.06;
        o.beamMat.opacity = baseOp + nightFactor * (o.beamIsMoving ? 0.34 : 0.22);
      }
      if (o.frontMat) {
        o.frontMat.emissiveIntensity = 0.08 + nightFactor * 0.42;
      }

      if (o.z - o.halfLen > DESPAWN_Z) {
        this._removeMesh(o.mesh);
        this.obstacles.splice(i, 1);
      }
    }

    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      c.z += speed * dt;
      c.rotY += dt * 3.6;
      if (c.z > DESPAWN_Z) {
        this.removeCoinAt(i);
      }
    }

    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const p = this.powerups[i];
      p.z += speed * dt;
      p.mesh.position.z = p.z;
      p.mesh.position.y = p.baseY + Math.sin(this.elapsedTime * 5.0 + p.phase) * 0.24;
      p.mesh.rotation.y += dt * 2.5;
      if (p.z > DESPAWN_Z) {
        this.removePowerupAt(i);
      }
    }

    this.nextChunkZ += speed * dt;
    while (this.nextChunkZ > SPAWN_HORIZON_Z) {
      this._spawnNextChunk(this.nextChunkZ);
    }

    // Spawn high-altitude sky coin ribbons while flying with Jetpack
    if (isJetpack) {
      if (!this._wasJetpack) {
        this.skyCoinZ = -42;
        this._lastSkyLane = 1;
      }
      this.skyCoinZ += speed * dt;
      while (this.skyCoinZ > -145) {
        // Shift by at most 1 lane per ribbon so player can weave through all sky coins
        const delta = Math.floor(Math.random() * 3) - 1;
        const laneIdx = Math.max(0, Math.min(2, this._lastSkyLane + delta));
        this._lastSkyLane = laneIdx;
        this._spawnCoinLine(laneIdx, this.skyCoinZ, 7, 3.0, PHYSICS.jetpackHeight + 0.4, true);
        this.skyCoinZ -= 24;
      }
    } else if (this._wasJetpack) {
      // Clean up unreachable sky coins left ahead when Jetpack ends
      this.clearSkyCoins();
      this.skyCoinZ = -42;
    }
    this._wasJetpack = isJetpack;
  }

  clearObstaclesAhead(maxDistance = 32) {
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const o = this.obstacles[i];
      const frontWithRamp = o.z + o.halfLen + (o.rampLength || 0);
      const back = o.z - o.halfLen;
      if (frontWithRamp > -maxDistance && back < 12) {
        this._removeMesh(o.mesh);
        this.obstacles.splice(i, 1);
      }
    }
  }

  _canSpawnMovingTrain(laneIdx, centerZ) {
    const halfLen = PHYSICS.trainLength * 0.5;
    // Max relative distance a moving train can gain from Z=-80 to Z=0 at baseSpeed (24 m/s):
    // 14 * (80 / 38) = 29.5m. Add safety margin for train length + breathing room.
    const maxOvertake = 31;
    const sweepBack = centerZ - halfLen - 2;
    const sweepFront = centerZ + halfLen + maxOvertake + 4;

    // 1. Ensure lane ahead of this moving train is completely clear along its overtake runway
    for (const o of this.obstacles) {
      if (o.lane !== laneIdx) continue;
      const oBack = o.z - o.halfLen;
      const oFront = o.z + o.halfLen + (o.rampLength || 0);
      if (oFront >= sweepBack && oBack <= sweepFront) {
        return false;
      }
    }

    // 2. Ensure the moving train cannot overlap a 2-lane impassable wall in the other two lanes
    const otherLanes = [0, 1, 2].filter((l) => l !== laneIdx);
    const blocksA = [];
    const blocksB = [];
    for (const o of this.obstacles) {
      // Non-ramp trains are impassable on foot (barriers and ramp trains are passable)
      if (o.type !== 'train' || o.hasRamp) continue;
      const oBack = o.z - o.halfLen - 2.5;
      const oFront = o.z + o.halfLen + 2.5;
      if (oFront < sweepBack || oBack > sweepFront) continue;
      if (o.lane === otherLanes[0]) blocksA.push([oBack, oFront]);
      else if (o.lane === otherLanes[1]) blocksB.push([oBack, oFront]);
    }

    for (const [a0, a1] of blocksA) {
      for (const [b0, b1] of blocksB) {
        // If both other lanes overlap in Z inside our sweep zone, a moving train would seal all 3 lanes!
        if (Math.max(a0, b0) <= Math.min(a1, b1)) {
          return false;
        }
      }
    }

    return true;
  }

  _pickMovingTrainLane(candidates, centerZ) {
    for (const lane of candidates) {
      if (this._canSpawnMovingTrain(lane, centerZ)) {
        return lane;
      }
    }
    return -1;
  }

  _spawnTrain(laneIdx, centerZ, { hasRamp = false, isMoving = false } = {}) {
    // Ramps are only on stationary trains; verify moving train safety before spawning
    const safeMoving = Boolean(isMoving && !hasRamp && this._canSpawnMovingTrain(laneIdx, centerZ));
    const variant = Math.floor(Math.random() * 5);
    const { group, beamMat, frontMat } = createTrainMesh(this.textures, variant, {
      hasRamp,
      isMoving: safeMoving,
    });
    group.position.set(LANES[laneIdx], 0, centerZ);
    this.scene.add(group);

    this.obstacles.push({
      type: 'train',
      lane: laneIdx,
      x: LANES[laneIdx],
      z: centerZ,
      prevZ: centerZ,
      halfWidth: PHYSICS.trainWidth * 0.46,
      halfLen: PHYSICS.trainLength * 0.5,
      height: PHYSICS.trainHeight,
      hasRamp,
      rampLength: hasRamp ? PHYSICS.rampLength : 0,
      isMoving: safeMoving,
      beamIsMoving: safeMoving,
      movingActive: false,
      extraSpeed: safeMoving ? MOVING_TRAIN_EXTRA_SPEED : 0,
      mesh: group,
      beamMat,
      frontMat,
    });
  }

  _spawnLowBarrier(laneIdx, z) {
    const mesh = createLowBarrierMesh(this.textures);
    mesh.position.set(LANES[laneIdx], 0, z);
    this.scene.add(mesh);
    this.obstacles.push({
      type: 'low_barrier',
      lane: laneIdx,
      x: LANES[laneIdx],
      z,
      prevZ: z,
      halfWidth: 1.15,
      halfLen: 0.42,
      height: 1.25,
      hasRamp: false,
      rampLength: 0,
      isMoving: false,
      movingActive: false,
      extraSpeed: 0,
      mesh,
    });
  }

  _spawnHighBarrier(laneIdx, z) {
    const mesh = createHighBarrierMesh(this.textures);
    mesh.position.set(LANES[laneIdx], 0, z);
    this.scene.add(mesh);
    this.obstacles.push({
      type: 'high_barrier',
      lane: laneIdx,
      x: LANES[laneIdx],
      z,
      prevZ: z,
      halfWidth: 1.18,
      halfLen: 0.42,
      minY: 1.25, // Rolling player is under 1.05 -> passes safely underneath!
      height: 2.95,
      hasRamp: false,
      rampLength: 0,
      isMoving: false,
      movingActive: false,
      extraSpeed: 0,
      mesh,
    });
  }

  _spawnCoin(laneIdx, z, y = 1.05, isSky = false) {
    if (this.coins.length >= MAX_COINS) return;
    this.coins.push({
      x: LANES[laneIdx],
      y,
      z,
      rotY: (z * 0.15) % (Math.PI * 2),
      isSky,
    });
  }

  _spawnCoinLine(laneIdx, startZ, count, spacing = 2.6, y = 1.05, isSky = false) {
    for (let i = 0; i < count; i++) {
      this._spawnCoin(laneIdx, startZ - i * spacing, y, isSky);
    }
  }

  _spawnCoinJumpArc(laneIdx, centerZ) {
    const offsets = [-4.2, -2.1, 0, 2.1, 4.2];
    const heights = [1.1, 2.35, 2.95, 2.35, 1.1];
    for (let i = 0; i < offsets.length; i++) {
      this._spawnCoin(laneIdx, centerZ + offsets[i], heights[i]);
    }
  }

  _spawnPowerup(laneIdx, z, y = 1.35) {
    const pool = ['jetpack', 'magnet', 'sneakers', 'multiplier', 'hoverboard'];
    const type = pool[Math.floor(Math.random() * pool.length)];
    const mesh = createPowerupMesh(type);
    mesh.position.set(LANES[laneIdx], y, z);
    this.scene.add(mesh);
    this.powerups.push({
      type,
      x: LANES[laneIdx],
      y,
      baseY: y,
      z,
      phase: Math.random() * Math.PI * 2,
      mesh,
    });
  }

  _spawnNextChunk(startZ) {
    this.chunksSpawned += 1;
    this.powerupCooldown -= 1;

    // Curated fair patterns — ALWAYS at least one guaranteed safe path!
    const patterns = [
      'ramp_roof_chain',
      'slalom_barriers',
      'express_oncoming',
      'split_trains',
      'barrier_gauntlet',
      'twin_ramps',
    ];

    // Gentle opening chunks so player warms up smoothly
    let pattern;
    if (this.chunksSpawned === 1) {
      pattern = 'slalom_barriers';
    } else if (this.chunksSpawned === 2) {
      pattern = 'ramp_roof_chain';
    } else {
      pattern = patterns[Math.floor(Math.random() * patterns.length)];
    }

    const shuffledLanes = shuffleLanes();
    const L0 = shuffledLanes[0];
    const L1 = shuffledLanes[1];
    const L2 = shuffledLanes[2];

    let chunkLength = 36;

    if (pattern === 'ramp_roof_chain') {
      // Climbable ramp onto train roof + 2nd train car to jump roof-to-roof!
      // train1Z = startZ - 16 keeps ramp start at startZ - 1.35 (strictly inside chunk)
      const train1Z = startZ - 16;
      const train2Z = train1Z - PHYSICS.trainLength - 4.5;
      this._spawnTrain(L0, train1Z, { hasRamp: true });
      this._spawnTrain(L0, train2Z, { hasRamp: false });

      // Coins leading up the ramp and across both train roofs
      for (let i = 0; i < 4; i++) {
        const rz = train1Z + PHYSICS.trainLength * 0.5 + PHYSICS.rampLength - 1.2 - i * 1.8;
        const ry = 0.8 + (i / 3) * (PHYSICS.trainHeight + 0.25);
        this._spawnCoin(L0, rz, ry);
      }
      this._spawnCoinLine(L0, train1Z + 4.5, 5, 2.4, PHYSICS.trainHeight + 1.0);
      this._spawnCoinLine(L0, train2Z + 4.5, 4, 2.4, PHYSICS.trainHeight + 1.0);

      // Side lanes: 1 stationary train and 1 open lane with barriers
      this._spawnTrain(L1, train1Z - 8, { hasRamp: false });
      this._spawnLowBarrier(L2, startZ - 8);
      this._spawnHighBarrier(L2, startZ - 28);
      this._spawnCoinLine(L2, startZ - 14, 4, 2.5, 1.05);

      if (this.powerupCooldown <= 0) {
        this._spawnPowerup(L0, train2Z - 5.5, PHYSICS.trainHeight + 1.4);
        this.powerupCooldown = 3 + Math.floor(Math.random() * 2);
      }
      chunkLength = 48;
    } else if (pattern === 'slalom_barriers') {
      // Rhythmic jump & roll barriers with coin arcs
      this._spawnLowBarrier(L0, startZ - 7);
      this._spawnCoinJumpArc(L0, startZ - 7);

      this._spawnHighBarrier(L1, startZ - 7);
      this._spawnCoinLine(L1, startZ - 3, 5, 2.2, 0.8);

      this._spawnTrain(L2, startZ - 15, { hasRamp: false });

      this._spawnHighBarrier(L0, startZ - 23);
      this._spawnLowBarrier(L1, startZ - 23);
      this._spawnCoinJumpArc(L1, startZ - 23);

      if (this.powerupCooldown <= 0) {
        this._spawnPowerup(L0, startZ - 29, 1.35);
        this.powerupCooldown = 3 + Math.floor(Math.random() * 2);
      }
      chunkLength = 36;
    } else if (pattern === 'express_oncoming') {
      // Fast moving oncoming train in a verified-clear lane, stationary train in 2nd lane, safe escape in 3rd
      const movingZ = startZ - 26;
      const safeMovingLane = this._pickMovingTrainLane(shuffledLanes, movingZ);
      const mLane = safeMovingLane !== -1 ? safeMovingLane : L0;
      const remaining = shuffledLanes.filter((l) => l !== mLane);
      const sLane = remaining[0];
      const oLane = remaining[1];

      // Spawn stationary train & escape barrier first so moving train validation also sees them
      this._spawnTrain(sLane, startZ - 16, { hasRamp: Math.random() > 0.45 });
      this._spawnLowBarrier(oLane, startZ - 10);
      this._spawnCoinJumpArc(oLane, startZ - 10);
      this._spawnCoinLine(oLane, startZ - 18, 4, 2.4, 1.05);

      this._spawnTrain(mLane, movingZ, { isMoving: safeMovingLane !== -1 });

      if (this.powerupCooldown <= 0) {
        this._spawnPowerup(oLane, startZ - 30, 1.35);
        this.powerupCooldown = 3 + Math.floor(Math.random() * 2);
      }
      chunkLength = 40;
    } else if (pattern === 'split_trains') {
      // Two outer trains framing a fast center corridor
      const lane0HasRamp = Math.random() > 0.5;
      this._spawnTrain(0, startZ - 16, { hasRamp: lane0HasRamp });
      this._spawnTrain(2, startZ - 19, { hasRamp: false });
      this._spawnHighBarrier(1, startZ - 8);
      this._spawnLowBarrier(1, startZ - 22);
      this._spawnCoinLine(1, startZ - 4, 4, 2.4, 0.85);
      this._spawnCoinJumpArc(1, startZ - 22);

      if (this.powerupCooldown <= 0) {
        if (lane0HasRamp) {
          this._spawnPowerup(0, startZ - 16, PHYSICS.trainHeight + 1.4);
        } else {
          this._spawnPowerup(1, startZ - 30, 1.35);
        }
        this.powerupCooldown = 3 + Math.floor(Math.random() * 2);
      }
      chunkLength = 38;
    } else if (pattern === 'barrier_gauntlet') {
      // All 3 lanes have solvable barriers (mix of jump & roll), followed by open lane + train
      this._spawnLowBarrier(0, startZ - 7);
      this._spawnHighBarrier(1, startZ - 7);
      this._spawnLowBarrier(2, startZ - 7);
      this._spawnCoinJumpArc(0, startZ - 7);

      const trainZ = startZ - 28;
      const allowMoving = this.chunksSpawned > 3;
      const safeMovingLane = allowMoving ? this._pickMovingTrainLane(shuffledLanes, trainZ) : -1;
      const mLane = safeMovingLane !== -1 ? safeMovingLane : L0;
      const remaining = shuffledLanes.filter((l) => l !== mLane);
      const bLane = remaining[0];
      const openLane = remaining[1];

      // Diagonal coin sweep leading safely toward openLane (never into the train!)
      const midLane = openLane === 0 ? 0 : 1;
      this._spawnCoin(0, startZ - 14, 1.05);
      this._spawnCoin(midLane, startZ - 17, 1.05);
      this._spawnCoin(openLane, startZ - 20, 1.05);

      this._spawnHighBarrier(bLane, startZ - 25);
      this._spawnCoinLine(openLane, startZ - 23, 4, 2.4, 1.05);
      this._spawnTrain(mLane, trainZ, { isMoving: safeMovingLane !== -1 });

      chunkLength = 42;
    } else {
      // twin_ramps: two climbable trains side by side, player can hop between roofs!
      const train0Z = startZ - 16;
      const train1Z = startZ - 25;
      this._spawnTrain(L0, train0Z, { hasRamp: true });
      this._spawnTrain(L1, train1Z, { hasRamp: true });
      this._spawnCoinLine(L0, train0Z + 4.5, 5, 2.4, PHYSICS.trainHeight + 1.0);
      this._spawnCoinLine(L1, train1Z + 4.5, 4, 2.4, PHYSICS.trainHeight + 1.0);
      this._spawnHighBarrier(L2, startZ - 15);
      this._spawnCoinLine(L2, startZ - 11, 5, 2.3, 0.85);

      if (this.powerupCooldown <= 0) {
        this._spawnPowerup(L1, train1Z - 5.5, PHYSICS.trainHeight + 1.4);
        this.powerupCooldown = 3 + Math.floor(Math.random() * 2);
      }
      chunkLength = 42;
    }

    this.nextChunkZ -= chunkLength;
  }
}
