export type Orientation = 'slash' | 'backslash';
export type MirrorState = readonly [Orientation, Orientation, Orientation];
export type Point = { x: number; y: number };

export const WIDTH = 7;
export const HEIGHT = 6;
export const SOURCE = { x: 0, y: 3 } as const;
export const TARGET = { x: 5, y: 4 } as const;
export const MIRRORS = [{ x: 2, y: 3 }, { x: 2, y: 1 }, { x: 5, y: 1 }] as const;
export const INITIAL: MirrorState = ['backslash', 'backslash', 'slash'];

export function turn(state: MirrorState, index: number): MirrorState {
    if (index !== 0 && index !== 1 && index !== 2) return state;
    const next: [Orientation, Orientation, Orientation] = [...state];
    next[index] = state[index] === 'slash' ? 'backslash' : 'slash';
    return next;
}

export function trace(state: MirrorState): { points: Point[]; won: boolean } {
    const points: Point[] = [SOURCE];
    let { x, y }: Point = SOURCE;
    let dx = 1;
    let dy = 0;

    for (let step = 0; step < WIDTH * HEIGHT * 4; step++) {
        const nextX = x + dx;
        const nextY = y + dy;
        if (nextX < 0 || nextX >= WIDTH || nextY < 0 || nextY >= HEIGHT) {
            points.push({ x: x + dx / 2, y: y + dy / 2 });
            return { points, won: false };
        }

        x = nextX;
        y = nextY;
        points.push({ x, y });
        if (x === TARGET.x && y === TARGET.y) return { points, won: true };

        const index = MIRRORS.findIndex(mirror => mirror.x === x && mirror.y === y);
        if (index !== -1) {
            [dx, dy] = state[index] === 'slash' ? [-dy, -dx] : [dy, dx];
        }
    }

    return { points, won: false };
}
