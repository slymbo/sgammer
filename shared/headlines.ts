/**
 * Fake-news templates scammers can plant, and genuine headlines the market director publishes.
 * `{coin}` is replaced by the current round's ticker (e.g. $TFROG). Headlines stay in English on
 * purpose: like real crypto social media, the "news" is the same for every player in the one game.
 */
export const SCAM_HEADLINES = {
  bullish: [
    'BREAKING: A big exchange is listing {coin} next week, sources say',
    'A famous trader just changed their bio to {coin} 👀',
    '{coin} partners with a top-3 trading protocol (leaked deck)',
    'Whale wallet accumulating {coin} — 50M more incoming',
  ],
  bearish: [
    'URGENT: {coin} contract has a hidden mint function',
    'Dev wallet seen moving tokens to an exchange',
    'Regulators reportedly investigating {coin} promoters',
    'Top holder says they are dumping everything at the open',
  ],
} as const;

export const SYSTEM_REAL_NEWS = {
  bullish: ['{coin} trending #1 on degen screener', 'An influencer with 400K followers shills {coin}', 'Community raid: {coin} memes flood the timeline'],
  bearish: ['Screener flags {coin} as high risk', 'Big holders taking profit on {coin}'],
} as const;

export const headline = (template: string, symbol: string) => template.replaceAll('{coin}', `$${symbol}`);
