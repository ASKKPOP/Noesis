'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { HEIGHT, MIRRORS, SOURCE, TARGET, WIDTH } from '@/lib/workshop-puzzle';

type Props = {
    orientations: readonly ('slash' | 'backslash')[];
    points: readonly { x: number; y: number }[];
    won: boolean;
};

const tileX = (x: number) => x - (WIDTH - 1) / 2;
const tileZ = (y: number) => y - (HEIGHT - 1) / 2;
const beamHeight = 0.64;

function mountWorkshop(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement) {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b151e');

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
    camera.position.set(7, 9.5, 10.5);
    camera.lookAt(0, 0.05, 0);

    const daylight = new THREE.DirectionalLight('#ffd9a2', 2.4);
    daylight.position.set(-3, 7, 4);
    scene.add(daylight, new THREE.HemisphereLight('#b0eaff', '#243146', 1.9));

    const steel = new THREE.MeshStandardMaterial({ color: '#283d4b', roughness: 0.55, metalness: 0.4 });
    const gunmetal = new THREE.MeshStandardMaterial({ color: '#152733', roughness: 0.68 });
    const edging = new THREE.MeshStandardMaterial({ color: '#407377', roughness: 0.46 });
    const floor = ['#253b49', '#293f4d'].map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    const mirror = new THREE.MeshStandardMaterial({
        color: '#cee9df', metalness: 0.48, roughness: 0.2, emissive: '#35666a', emissiveIntensity: 0.29,
    });
    const amber = new THREE.MeshBasicMaterial({ color: '#ffba66' });
    const lamp = new THREE.MeshStandardMaterial({
        color: '#b9d4ca', roughness: 0.58, emissive: '#243a3c', emissiveIntensity: 0.5,
    });

    function box(parent: THREE.Object3D, size: [number, number, number], at: [number, number, number], material: THREE.Material) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
        mesh.position.set(...at);
        parent.add(mesh);
        return mesh;
    }

    box(scene, [WIDTH + 0.18, 0.38, HEIGHT + 0.18], [0, -0.24, 0], gunmetal);
    const floorTile = new THREE.BoxGeometry(0.974, 0.12, 0.974);
    for (let y = 0; y < HEIGHT; y++) {
        for (let x = 0; x < WIDTH; x++) {
            const tile = new THREE.Mesh(floorTile, floor[(x + y) % 2]);
            tile.position.set(tileX(x), -0.06, tileZ(y));
            scene.add(tile);
        }
    }

    box(scene, [WIDTH + 0.28, 0.85, 0.16], [0, 0.34, -HEIGHT / 2 - 0.085], steel);
    box(scene, [0.16, 0.85, HEIGHT], [-WIDTH / 2 - 0.085, 0.34, 0], steel);
    box(scene, [WIDTH + 0.28, 0.045, 0.2], [0, 0.78, -HEIGHT / 2 - 0.085], edging);
    box(scene, [0.2, 0.045, HEIGHT], [-WIDTH / 2 - 0.085, 0.78, 0], edging);
    for (let x = -3; x <= 3; x++) {
        box(scene, [0.045, 0.6, 0.08], [x, 0.43, -HEIGHT / 2 + 0.01], gunmetal);
    }

    const resources = new Set<THREE.Texture>();
    function marker(label: string, x: number, z: number) {
        const art = document.createElement('canvas');
        art.width = 64;
        art.height = 64;
        const ctx = art.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#0b151e';
        ctx.beginPath();
        ctx.arc(32, 32, 29, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#a8ebe4';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = '#e9fffb';
        ctx.font = '600 32px system-ui';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(label, 32, 32);
        const map = new THREE.CanvasTexture(art);
        map.colorSpace = THREE.SRGBColorSpace;
        resources.add(map);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false }));
        sprite.position.set(x, 1.38, z);
        sprite.scale.set(0.35, 0.35, 1);
        scene.add(sprite);
    }

    const rotors = MIRRORS.map(({ x, y }, i) => {
        const px = tileX(x), pz = tileZ(y);
        box(scene, [0.72, 0.14, 0.72], [px, 0.07, pz], gunmetal);
        box(scene, [0.39, 0.16, 0.39], [px, 0.17, pz], edging);

        const rotor = new THREE.Group();
        rotor.position.set(px, 0, pz);
        box(rotor, [1.02, 0.92, 0.11], [0, 0.65, 0], steel);
        box(rotor, [0.88, 0.77, 0.13], [0, 0.65, 0], mirror);
        box(rotor, [1.06, 0.065, 0.15], [0, 1.12, 0], edging);
        scene.add(rotor);
        marker('ABC'[i], px, pz);
        return rotor;
    });

    const sx = tileX(SOURCE.x), sz = tileZ(SOURCE.y);
    box(scene, [0.76, 0.45, 0.68], [sx, 0.23, sz], gunmetal);
    box(scene, [0.69, 0.35, 0.52], [sx, 0.62, sz], steel);
    box(scene, [0.11, 0.19, 0.34], [sx + 0.36, beamHeight, sz], amber);
    box(scene, [0.52, 0.03, 0.08], [sx - 0.02, 0.81, sz], edging);

    const tx = tileX(TARGET.x), tz = tileZ(TARGET.y);
    box(scene, [0.68, 0.18, 0.64], [tx, 0.09, tz], gunmetal);
    box(scene, [0.42, 0.35, 0.42], [tx, 0.31, tz], steel);
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.245, 18, 12), lamp);
    globe.position.set(tx, beamHeight, tz);
    scene.add(globe);
    const pool = new THREE.PointLight('#ffd873', 0, 2.5, 1.6);
    pool.position.set(tx, 0.88, tz);
    scene.add(pool);

    const beamCore = new THREE.MeshBasicMaterial({ color: '#fff1a3' });
    const beamGlow = new THREE.MeshBasicMaterial({
        color: '#ff9d37', transparent: true, opacity: 0.33, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const segmentGeometry = new THREE.CylinderGeometry(1, 1, 1, 8);
    const beams: THREE.Group[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), direction = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    function draw() {
        renderer.render(scene, camera);
    }

    function resize() {
        const { width, height } = canvas.getBoundingClientRect();
        if (!width || !height) return;
        const aspect = width / height;
        const span = Math.max(4.55, 5.8 / aspect);
        camera.left = -span * aspect;
        camera.right = span * aspect;
        camera.top = span;
        camera.bottom = -span;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.7));
        renderer.setSize(width, height, false);
        draw();
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return {
        update({ orientations, points, won }: Props) {
            rotors.forEach((rotor, index) => {
                rotor.rotation.y = orientations[index] === 'slash' ? Math.PI / 4 : -Math.PI / 4;
            });
            lamp.emissive.set(won ? '#ffc04e' : '#243a3c');
            lamp.emissiveIntensity = won ? 2.8 : 0.5;
            pool.intensity = won ? 9 : 0;
            for (const [index, point] of points.slice(1).entries()) {
                const previous = points[index];
                const beam = beams[index] ?? new THREE.Group();
                if (!beams[index]) {
                    for (const [material, thickness] of [[beamCore, 0.024], [beamGlow, 0.075]] as const) {
                        const mesh = new THREE.Mesh(segmentGeometry, material);
                        mesh.scale.set(thickness, 1, thickness);
                        beam.add(mesh);
                    }
                    beams[index] = beam;
                    scene.add(beam);
                }
                a.set(tileX(previous.x), beamHeight, tileZ(previous.y));
                b.set(tileX(point.x), beamHeight, tileZ(point.y));
                direction.subVectors(b, a);
                const length = direction.length();
                beam.visible = length > 0;
                if (!beam.visible) continue;
                beam.position.addVectors(a, b).multiplyScalar(0.5);
                beam.quaternion.setFromUnitVectors(up, direction.normalize());
                beam.scale.y = length;
            }
            for (const beam of beams.slice(Math.max(0, points.length - 1))) beam.visible = false;
            draw();
        },
        dispose() {
            observer.disconnect();
            const geometries = new Set<THREE.BufferGeometry>([segmentGeometry]);
            const materials = new Set<THREE.Material>([beamCore, beamGlow]);
            scene.traverse(object => {
                if (object instanceof THREE.Mesh) {
                    geometries.add(object.geometry);
                    if (Array.isArray(object.material)) object.material.forEach(material => materials.add(material));
                    else materials.add(object.material);
                }
                if (object instanceof THREE.Sprite) materials.add(object.material);
            });
            geometries.forEach(geometry => geometry.dispose());
            materials.forEach(material => material.dispose());
            resources.forEach(texture => texture.dispose());
            renderer.dispose();
        },
    };
}

export default function WorkshopScene({ orientations, points, won }: Props) {
    const view = useRef<ReturnType<typeof mountWorkshop> | undefined>(undefined);
    const [unavailable, setUnavailable] = useState(false);
    const attach = useCallback((canvas: HTMLCanvasElement | null) => {
        if (!canvas) return;
        let renderer: THREE.WebGLRenderer | undefined;
        try {
            renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
            view.current = mountWorkshop(renderer, canvas);
        } catch {
            renderer?.dispose();
            setUnavailable(true);
            return;
        }

        const lost = () => setUnavailable(true);
        canvas.addEventListener('webglcontextlost', lost);
        return () => {
            canvas.removeEventListener('webglcontextlost', lost);
            view.current?.dispose();
            view.current = undefined;
        };
    }, []);

    useLayoutEffect(() => {
        view.current?.update({ orientations, points, won });
    }, [orientations, points, won]);

    return unavailable
        ? <p>The 3D preview is unavailable. You can still play using the board and controls.</p>
        : <canvas ref={attach} aria-hidden="true" style={{ display: 'block', width: '100%', aspectRatio: '16 / 10' }} />;
}
