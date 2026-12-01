'use client';

import { CAR_BRANDS, ringIconForBrand } from '@/components/car/constants';
import styles from '@/app/bounty-racing/bounty-racing.module.css';

type Tab = 'settings' | 'records' | 'rules';

const ODDS: Record<number, string> = {
  2: '49%-50%',
  5: '19%-20%',
  8: '12%-13%',
  18: '5%-6%',
  20: '4%-5%',
  30: '3%-4%',
  50: '2%-3%',
  66: '1.5%-2%',
  88: '1.1%-1.5%',
  100: '1%-1.1%',
};

const PAIR_IDS = [
  'bmw',
  'vw',
  'mercedes',
  'jaguar',
  'landrover',
  'porsche',
  'lamborghini',
  'ferrari',
  'bentley',
  'bugatti',
];

const NAMES: Record<string, string> = {
  vw: 'Volkswagen',
  mercedes: 'Mercedes',
};

type Props = {
  tab: Tab;
  onTab: (tab: Tab) => void;
  onClose: () => void;
  sfxVolume: number;
  musicVolume: number;
  onSfx: (value: number) => void;
  onMusic: (value: number) => void;
  history: string[];
};

export function CarHelpSheet({
  tab,
  onTab,
  onClose,
  sfxVolume,
  musicVolume,
  onSfx,
  onMusic,
  history,
}: Props) {
  const byId = new Map(CAR_BRANDS.map((brand) => [brand.id, brand]));
  const prizes = [...CAR_BRANDS].sort((a, b) => a.multiplier - b.multiplier);

  return (
    <div className={styles.helpOverlay} role="dialog" aria-label="Bounty Racing help">
      <div className={styles.helpPanel}>
        <div className={styles.helpRibbon}>BOUNTY RACING</div>
        <div className={styles.helpTabs}>
          {(['settings', 'records', 'rules'] as Tab[]).map((id) => (
            <button
              key={id}
              type="button"
              className={`${styles.helpTab} ${tab === id ? styles.helpTabOn : ''}`}
              onClick={() => onTab(id)}
            >
              {id === 'settings' ? 'Settings' : id === 'records' ? 'Records' : 'Rules'}
            </button>
          ))}
        </div>
        <div className={styles.helpBody}>
          {tab === 'settings' && (
            <>
              <label className={styles.helpSliderRow}>
                <span aria-hidden>🔊</span>
                <input
                  className={styles.helpSlider}
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(sfxVolume * 100)}
                  onChange={(event) => onSfx(Number(event.target.value) / 100)}
                  aria-label="Sound"
                />
              </label>
              <label className={styles.helpSliderRow}>
                <span aria-hidden>♪</span>
                <input
                  className={styles.helpSlider}
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(musicVolume * 100)}
                  onChange={(event) => onMusic(Number(event.target.value) / 100)}
                  aria-label="Music"
                />
              </label>
            </>
          )}
          {tab === 'records' &&
            (history.length === 0 ? (
              <div className={styles.helpEmpty}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/splash_logo.webp" alt="Bounty Racing" draggable={false} />
              </div>
            ) : (
              <div className={styles.helpRecordGrid}>
                {history.map((brandId, index) => {
                  const ring = ringIconForBrand(brandId);
                  const brand = byId.get(brandId);
                  return (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={`${brandId}-${index}`}
                      src={ring?.src || brand?.logo || '/splash_logo.webp'}
                      alt={brand?.name || ''}
                      draggable={false}
                    />
                  );
                })}
              </div>
            ))}
          {tab === 'rules' && (
            <>
              <p className={styles.helpRules}>1. Select chips and place your bets.</p>
              <p className={styles.helpRules}>
                2. After each round, the highlight lands on a winning logo. If you bet on it,
                you win the corresponding multiplier reward.
              </p>
              <p className={styles.helpRules}>3. Payout Multipliers</p>
              <div className={styles.helpMult}>
                {PAIR_IDS.map((id) => {
                  const brand = byId.get(id);
                  if (!brand) return null;
                  return (
                    <div key={id} className={styles.helpMultItem}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={brand.logo} alt="" draggable={false} />
                      <span>X{brand.multiplier}</span>
                    </div>
                  );
                })}
              </div>
              <p className={styles.helpResults}>Results</p>
              <table className={styles.helpTable}>
                <thead>
                  <tr>
                    <th>Prizes</th>
                    <th>Awards</th>
                    <th>Prizes</th>
                    <th>Awards</th>
                  </tr>
                </thead>
                <tbody>
                  {prizes.slice(0, 5).map((brand, index) => {
                    const other = prizes[index + 5];
                    return (
                      <tr key={brand.id}>
                        <td>{NAMES[brand.id] || brand.name}</td>
                        <td>{ODDS[brand.multiplier] || ''}</td>
                        <td>{other ? NAMES[other.id] || other.name : ''}</td>
                        <td>{other ? ODDS[other.multiplier] || '' : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
        <button type="button" className={styles.helpClose} aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
    </div>
  );
}
