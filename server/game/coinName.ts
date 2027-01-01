/**
 * Coin minting — every round launches a brand-new memecoin with a random name and ticker.
 * Names are built from two word lists so there are thousands of combinations; the ticker
 * is derived from the name (3–6 uppercase letters) and never equals "SGAM".
 */
import type { CoinInfo } from '../../shared/types';
import type { Rng } from './rng';
import { isClean } from '../../shared/moderation';

const FIRST = [
  'Turbo', 'Moon', 'Based', 'Giga', 'Rocket', 'Lazy', 'Golden', 'Cyber', 'Baby', 'Mega', 'Hyper', 'Laser', 'Space', 'Diamond',
  'Pixel', 'Sleepy', 'Angry', 'Fluffy', 'Quantum', 'Neon', 'Shadow', 'Wild', 'Royal', 'Crispy', 'Sigma', 'Retro', 'Frosty', 'Chunky',
];
const SECOND = [
  'Frog', 'Puppy', 'Cat', 'Toad', 'Ape', 'Fox', 'Panda', 'Otter', 'Hamster', 'Goose', 'Llama', 'Wizard', 'Penguin', 'Duck', 'Banana',
  'Taco', 'Noodle', 'Potato', 'Corgi', 'Whale', 'Raccoon', 'Gecko', 'Moose', 'Bison', 'Tiger', 'Koala', 'Sloth', 'Unicorn',
];

export function mintCoin(rng: Rng, avoid: string[] = []): CoinInfo {
  for (let i = 0; i < 20; i++) {
    const a = rng.pick(FIRST), b = rng.pick(SECOND);
    const name = `${a} ${b}`;
    const symbol = ticker(a, b);
    // No adult or rude words in the name or the ticker ("Royal Ape" would be $RAPE).
    if (symbol !== 'SGAM' && !avoid.includes(symbol) && isClean(name) && isClean(symbol)) return { name, symbol };
  }
  return { name: 'Mystery Coin', symbol: `MYS${rng.int(10, 99)}` };
}

/** "Turbo Frog" → "TFROG", "Moon Duck" → "MDUCK" (max 6 letters). */
function ticker(a: string, b: string): string {
  return (a[0] + b).toUpperCase().slice(0, 6);
}
