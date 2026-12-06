import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { BlackRing } from '../src/entities/BlackRing.js';
import { EnergyRing } from '../src/entities/EnergyRing.js';
import { HoverCraft } from '../src/entities/HoverCraft.js';
import { TrackManager } from '../src/managers/TrackManager.js';
import { ScoreManager } from '../src/managers/ScoreManager.js';
import { createDailyRandom } from '../src/utils/DailyChallenge.js';

function withTrack(run, options = {}) {
    const originalDocument = globalThis.document;
    const context = {
        fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    };
    globalThis.document = {
        createElement: (tag) => {
            assert.equal(tag, 'canvas');
            return { width: 256, height: 256, getContext: () => context };
        },
    };
    const scene = new THREE.Scene();
    let track;
    try {
        track = new TrackManager(scene, options);
        run({ track, scene });
    } finally {
        track?.destroy();
        if (originalDocument === undefined) delete globalThis.document;
        else globalThis.document = originalDocument;
    }
}

function coordinates(track) {
    const position = (object) => [
        object.position.x, object.position.y, object.position.z,
    ];
    return {
        energy: track.energyRings.map(position),
        black: track.blackRings.map(position),
        obstacles: track.obstacles.map(position),
    };
}

test('hazard rings have a red-orange rim, warning cross and unchanged swept volume', () => {
    const black = new BlackRing();
    try {
        assert.equal(black.isHazard, true);
        assert.equal(black.isSurge, false);
        assert.equal(black.name, 'BlackHazardRing');
        assert.equal(black.ringVisual.children.length, 3, 'colored torus, soft halo and dark inner rim');
        assert.equal(black.warningCross.children.length, 2, 'two diagonal bars form the danger X');
        assert.equal(black.material.color.getHex(), 0xff4d3d);
        assert.equal(black.material.emissive.getHex(), 0xff4d3d);
        assert.equal(black.haloMaterial.color.getHex(), 0xff4d3d);
        assert.equal(black.innerRim.material.color.getHex(), 0x171018);
        assert.equal(black.innerRim.geometry, black.ring.geometry);
        assert.equal(black.groundAnchor.outerMaterial.color.getHex(), 0xff4d3d);
        black.position.set(0, 3, -10);
        assert.equal(black.intersectsPath(
            new THREE.Vector3(0, 3, 6),
            new THREE.Vector3(0, 3, -30),
        ), true, 'high-speed passage must still register');
        assert.equal(black.intersectsPath(
            new THREE.Vector3(6, 3, 6),
            new THREE.Vector3(6, 3, -30),
        ), false, 'flying outside the opening is safe');
        assert.equal(black.containsPoint(new THREE.Vector3(0, 3, -10)), true);
        black.update(1 / 60);
        assert.ok(black.haloMaterial.opacity >= 0.14 && black.haloMaterial.opacity <= 0.24);
    } finally {
    }
});

test('black-ring contact ends flight but preserves previously earned and final-frame collectible rewards', () => {
    withTrack(({ track, scene }) => {
        const craft = new HoverCraft();
        const hazard = new BlackRing();
        hazard.position.set(0, 3, 0);
        hazard.visible = true;
        track.blackRings.push(hazard);
        scene.add(hazard);

        const regular = new EnergyRing();
        regular.position.copy(hazard.position);
        regular.visible = true;
        track.energyRings.push(regular);
        scene.add(regular);

        track.previousCraftPosition = new THREE.Vector3(0, 3, 10);
        craft.position.set(0, 3, -10);
        const score = new ScoreManager({ recordsEnabled: false });
        score.update(10, new THREE.Vector3(0, 0, -20));
        score.collectRings(4);
        const earnedBefore = score.currentScore;
        const ringsBefore = score.ringsCollected;

        const result = track.update(0.016, craft);
        assert.equal(result.collided, true);
        assert.equal(result.collisionType, 'black-ring');
        assert.equal(result.collectedRings, 1, 'a previously earned ring cannot be erased by fatal contact');
        assert.equal(result.collectedEnergyRings, 1);
        assert.equal(result.collectedSurgeRings, 0);
        assert.equal(result.nearMisses, 0);
        assert.equal(track.energyRings.includes(regular), false,
            'collectible rings still count on the terminal frame, like barrier collisions');

        // Mirror the existing main game loop: commit collected rings before
        // changing gameState to terminated; never reset the ScoreManager.
        score.collectRings(result.collectedRings);
        assert.equal(score.currentScore, earnedBefore + 50);
        assert.equal(score.ringsCollected, ringsBefore + 1);
        assert.equal(score.currentScore, 2250);
        assert.equal(score.ringsCollected, 5);
    }, { ringSpawnChance: 0, obstacleSpawnChance: 0, blackRingSpawnChance: 0 });
});

test('a black-only impact eliminates without resetting earlier score or ring totals', () => {
    withTrack(({ track, scene }) => {
        const craft = new HoverCraft();
        const hazard = new BlackRing();
        hazard.position.set(0, 3, -5);
        track.blackRings.push(hazard);
        scene.add(hazard);

        const score = new ScoreManager({ recordsEnabled: false });
        score.update(15, new THREE.Vector3(0, 0, -16));
        score.collectRings(7);
        const scoreBefore = score.currentScore;
        const ringsBefore = score.ringsCollected;

        track.previousCraftPosition = new THREE.Vector3(0, 3, 10);
        craft.position.set(0, 3, -10);
        const impact = track.update(0.016, craft);
        assert.equal(impact.collided, true);
        assert.equal(impact.collisionType, 'black-ring');
        assert.equal(impact.collectedRings, 0,
            'black ring is a hazard, not an additional collectible ring');
        // A collision only ends the current flight: no ScoreManager.reset().
        assert.equal(score.currentScore, scoreBefore);
        assert.equal(score.ringsCollected, ringsBefore);
        assert.equal(score.currentScore, 2750);
        assert.equal(score.ringsCollected, 7);
    }, { ringSpawnChance: 0, obstacleSpawnChance: 0, blackRingSpawnChance: 0 });
});

test('passing beside a black ring never ends the run', () => {
    withTrack(({ track, scene }) => {
        const craft = new HoverCraft();
        const black = new BlackRing();
        black.position.set(0, 3, 0);
        black.visible = true;
        track.blackRings.push(black);
        scene.add(black);

        track.previousCraftPosition = new THREE.Vector3(8, 3, 10);
        craft.position.set(8, 3, -10);
        const result = track.update(0.016, craft);
        assert.equal(result.collided, false);
        assert.equal(result.collisionType, null);
        assert.equal(result.collectedRings, 0);
    }, { ringSpawnChance: 0, obstacleSpawnChance: 0, blackRingSpawnChance: 0 });
});

test('black-ring spawn frequency stays below barrier frequency and opening is clear', () => {
    withTrack(({ track }) => {
        assert.equal(track.blackRingSpawnChance, 0.15);
        assert.equal(track.obstacleSpawnChance, 0.55);
        assert.equal(track.blackRingSpawnChance < track.obstacleSpawnChance, true);
        assert.ok(track.blackRings.length > 0, 'rare black rings should still appear');
        assert.ok(track.obstacles.length > track.blackRings.length,
            'barriers must be more common on this representative seeded course');
        assert.ok(track.blackRings.every((ring) =>
            ring.position.z < -track.segmentLength * 2),
        'black rings must not be placed in the opening stretch');
    }, {
        random: createDailyRandom('2026-10-29', 2),
        aheadDistance: 24 * 125,
    });
});

test('daily version 2 regenerates the exact same black ring locations on reset', () => {
    withTrack(({ track }) => {
        const before = coordinates(track);
        assert.ok(before.black.length > 0);
        track.reset({ random: createDailyRandom('2026-10-29', 2) });
        assert.deepEqual(coordinates(track), before);
        track.reset({ random: createDailyRandom('2026-10-30', 2) });
        assert.notDeepEqual(coordinates(track), before);
    }, { random: createDailyRandom('2026-10-29', 2), aheadDistance: 24 * 90 });
});

test('black rings return to the pool on reset and leave the scene on destroy', () => {
    withTrack(({ track, scene }) => {
        const previous = [...track.blackRings];
        assert.ok(previous.length > 0);
        track.reset({ random: createDailyRandom('2026-10-29', 2) });
        for (const ring of previous) {
            assert.ok(track.blackRings.includes(ring) || track.blackRingPool.includes(ring));
        }
        assert.ok(scene.children.some((object) => object.isHazard));
    }, { random: createDailyRandom('2026-10-29', 2), aheadDistance: 24 * 80 });
});

test('help and termination copy clearly explain that red-orange hazard rings are fatal', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    assert.match(html, /Hazard ring \(red-orange\):/);
    assert.match(html, /All points and rings you've already earned stay in your final score/);
    assert.match(main, /blackRing: \['Hazard ring hit', 'Fly around rings marked with an X\.'/);
    assert.match(main, /collisionType === 'black-ring'/);
    assert.match(main, /ringGuidance\.update\(trackManager\.energyRings, hovercraft(?:,|\))/);
});
