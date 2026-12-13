'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HEIGHT, INITIAL, MIRRORS, SOURCE, TARGET, WIDTH, trace, turn } from '@/lib/workshop-puzzle';
import WorkshopScene from './WorkshopScene';
import styles from './workshop.module.css';

const names = ['A', 'B', 'C'];

export default function WorkshopPage() {
    const [mirrors, setMirrors] = useState(INITIAL);
    const { points, won } = trace(mirrors);
    return <article className={styles.page}>
        <Link href="/portal/help/first-goal" className={styles.back}>First-goal plans</Link>
        <header>
            <h1>Light the workshop</h1>
            <p>Turn the three mirrors to guide the beam from the emitter to the lamp.</p>
        </header>
        <div className={styles.layout}>
            <section className={styles.view} aria-label="Workshop board">
                <WorkshopScene orientations={mirrors} points={points} won={won} />
                <details className={styles.map}>
                    <summary>Text board</summary>
                    <table aria-label="Positions and illuminated cells">
                        <tbody>
                            {Array.from({ length: HEIGHT }, (_, y) => <tr key={y}>
                                {Array.from({ length: WIDTH }, (_, x) => {
                                    const n = MIRRORS.findIndex(m => m.x === x && m.y === y);
                                    const label = SOURCE.x === x && SOURCE.y === y ? 'Emitter'
                                        : TARGET.x === x && TARGET.y === y ? 'Lamp'
                                            : n >= 0 ? `Mirror ${names[n]}` : '';
                                    const lit = points.some(p => p.x === x && p.y === y);
                                    const mirror = n < 0 ? '' : mirrors[n] === 'slash' ? '/' : '\\';
                                    return <td key={x} data-beam={lit} aria-label={
                                        `Row ${y + 1}, column ${x + 1}${label ? `, ${label}` : ''}${lit ? ', in beam' : ''}`
                                    }>{label || (lit ? '·' : '')}{mirror && ` ${mirror}`}</td>;
                                })}
                            </tr>)}
                        </tbody>
                    </table>
                </details>
            </section>
            <section className={styles.controls} aria-label="Mirror controls">
                <p className={styles.status} data-won={won} role="status">{won ? 'Workshop lit' : 'Lamp dark'}</p>
                <ol>
                    {mirrors.map((orientation, index) => <li key={names[index]}>
                        <span aria-hidden="true" className={styles.orientation}>{orientation === 'slash' ? '／' : '＼'}</span>
                        <div>
                            <button type="button" onClick={() => setMirrors(state => turn(state, index))}>
                                Turn mirror {names[index]}
                            </button>
                            <small>{orientation === 'slash' ? 'Forward slash' : 'Backslash'}</small>
                        </div>
                    </li>)}
                </ol>
                <button className={styles.reset} type="button" onClick={() => setMirrors(INITIAL)}>Reset puzzle</button>
            </section>
        </div>
    </article>;
}
