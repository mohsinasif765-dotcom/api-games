'use client';

import { useEffect, useState, type ReactNode } from 'react';
import styles from './fish.module.css';
import { FISH, RTP, VERSION, oddsText, type FishDef } from './config';
import { sfx } from './sfx';

export type AutoSettings = { codes: string[]; under20: boolean; countOn: boolean; count: number };

function Overlay({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div
      className={styles.overlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

function Close({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      className={styles.close}
      aria-label="Close"
      onClick={() => {
        sfx.click();
        onClose();
      }}
    />
  );
}

// ─── How to play ───────────────────────────────────────────────

const RULES = [
  'Aim the cannon and shoot the fish. Hold your finger on the sea to keep firing; the cannon follows it.',
  'Each bullet that hits a fish costs the amount shown under the cannon. A bullet that hits nothing costs nothing.',
  'Every fish has its own reward. A caught fish pays the cost × its multiplier, shown in the odds below.',
  'Bigger fish pay more but are harder to catch and may take many shots. Bosses swim in now and then — watch the red ribbon.',
  'Lock: turn it on and tap a fish. Every bullet chases that fish until it is caught or swims away.',
  'Auto: choose fish in Auto Shoot and the cannon picks the best one on screen and fires by itself.',
  'Bullets bounce off the edges. A bullet that reaches a fish already caught is not charged.',
  `Return to player: ${RTP}% on every bullet that hits.`,
];

function OddsCell({ f }: { f: FishDef }) {
  return (
    <span className={styles.oddsCell}>
      <i style={{ backgroundImage: `url(${f.art})` }} />
      <b>{oddsText(f)}</b>
    </span>
  );
}

export function HelpPopup({ onClose }: { onClose: () => void }) {
  const groups: Array<[string, FishDef[]]> = [
    ['Fish', FISH.filter((f) => f.cls === 'small' || f.cls === 'mid' || f.cls === 'big')],
    ['Special', FISH.filter((f) => f.cls === 'special')],
    ['Boss', FISH.filter((f) => f.cls === 'boss')],
  ];
  return (
    <Overlay onClose={onClose}>
      <div className={`${styles.panel} ${styles.helpPanel}`} role="dialog" aria-label="How to play">
        <span className={styles.titleHelp} role="heading" aria-level={2} aria-label="How to play" />
        <Close onClose={onClose} />
        <div className={styles.helpScroll}>
          {RULES.map((r) => (
            <p key={r}>{r}</p>
          ))}
          {groups.map(([name, list]) => (
            <div key={name} className={styles.oddsGroup}>
              <h3>{name} odds</h3>
              <div className={styles.oddsGrid}>
                {list.map((f) => (
                  <OddsCell key={f.code} f={f} />
                ))}
              </div>
            </div>
          ))}
          <small className={styles.version}>{VERSION}</small>
        </div>
      </div>
    </Overlay>
  );
}

// ─── Settings ──────────────────────────────────────────────────

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className={styles.setRow}>
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        className={styles.slider}
        style={{ '--p': value } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </label>
  );
}

export function SettingsPopup({
  sound,
  music,
  onSound,
  onMusic,
  onClose,
}: {
  sound: number;
  music: number;
  onSound: (v: number) => void;
  onMusic: (v: number) => void;
  onClose: () => void;
}) {
  return (
    <Overlay onClose={onClose}>
      <div className={`${styles.panel} ${styles.setPanel}`} role="dialog" aria-label="Settings">
        <Close onClose={onClose} />
        <Slider label="Sound" value={sound} onChange={onSound} />
        <Slider label="Music" value={music} onChange={onMusic} />
      </div>
    </Overlay>
  );
}

// ─── Auto Shoot ────────────────────────────────────────────────

const COUNT_STEP = 10;

export function AutoPopup({
  initial,
  onStart,
  onClose,
}: {
  initial: AutoSettings;
  onStart: (s: AutoSettings) => void;
  onClose: () => void;
}) {
  const [codes, setCodes] = useState<string[]>(initial.codes);
  const [under20, setUnder20] = useState(initial.under20);
  const [countOn, setCountOn] = useState(initial.countOn);
  const [count, setCount] = useState(initial.count);
  const tiles = FISH.filter((f) => f.tile);

  const toggle = (code: string) => {
    sfx.click();
    setCodes((cs) => (cs.includes(code) ? cs.filter((c) => c !== code) : [...cs, code]));
  };
  const step = (dir: 1 | -1) => {
    sfx.click();
    setCount((n) => Math.max(COUNT_STEP, Math.min(990, n + dir * COUNT_STEP)));
  };
  return (
    <Overlay onClose={onClose}>
      <div className={`${styles.panel} ${styles.autoPanel}`} role="dialog" aria-label="Auto Shoot">
        <span className={styles.titleAuto} role="heading" aria-level={2} aria-label="Auto Shoot" />
        <Close onClose={onClose} />
        <div className={styles.tiles}>
          {tiles.map((f) => {
            const on = codes.includes(f.code);
            return (
              <button
                key={f.code}
                type="button"
                className={`${styles.tile} ${on ? styles.tileOn : ''}`}
                aria-pressed={on}
                aria-label={`${f.name} ${oddsText(f)}`}
                onClick={() => toggle(f.code)}
              >
                <i style={{ backgroundImage: `url(${f.tile})` }} />
                <b>{oddsText(f)}</b>
              </button>
            );
          })}
        </div>
        <div className={styles.allRow}>
          <button
            type="button"
            className={styles.deselectAll}
            aria-label="Deselect all"
            onClick={() => {
              sfx.click();
              setCodes([]);
            }}
          />
          <button
            type="button"
            className={styles.selectAll}
            aria-label="Select all"
            onClick={() => {
              sfx.click();
              setCodes(tiles.map((f) => f.code));
            }}
          />
        </div>
        <div className={styles.checkRow}>
          <button
            type="button"
            className={styles.check}
            aria-pressed={under20}
            onClick={() => {
              sfx.click();
              setUnder20((v) => !v);
            }}
          >
            <i className={under20 ? styles.checkOn : styles.checkOff} />
            under 20
          </button>
        </div>
        <div className={styles.checkRow}>
          <button
            type="button"
            className={styles.check}
            aria-pressed={countOn}
            onClick={() => {
              sfx.click();
              setCountOn((v) => !v);
            }}
          >
            <i className={countOn ? styles.checkOn : styles.checkOff} />
            shoot count
          </button>
          <span className={styles.counter}>
            <button type="button" className={styles.stepMinus} aria-label="Fewer shots" onClick={() => step(-1)} />
            <b className={styles.field}>{count}</b>
            <button type="button" className={styles.stepPlus} aria-label="More shots" onClick={() => step(1)} />
          </span>
        </div>
        <button
          type="button"
          className={styles.start}
          aria-label="Start"
          onClick={() => {
            sfx.click();
            onStart({ codes, under20, countOn, count });
          }}
        />
      </div>
    </Overlay>
  );
}
