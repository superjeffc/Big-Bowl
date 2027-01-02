import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

const SITE_URL = 'https://bigbowl.superjeffc.com/';
const SITE_TITLE = 'Big Bowl — Free Online Fishbowl & Word Party Game';
const SITE_DESCRIPTION =
  'Play Big Bowl free online — a fast Fishbowl word party game with 4-digit QR lobbies, Taboo, Charades & Password rounds, plus a live scoreboard.';
const OG_IMAGE_URL = 'https://bigbowl.superjeffc.com/og-card.png?v=2';

const VIDEO_GAME_LD = {
  '@context': 'https://schema.org',
  '@type': 'VideoGame',
  name: 'Big Bowl',
  alternateName: ['Fishbowl Party Game', 'Big Bowl Word Party Game'],
  url: SITE_URL,
  image: OG_IMAGE_URL,
  description: SITE_DESCRIPTION,
  genre: ['Party Game', 'Word Game', 'Trivia'],
  gamePlatform: ['Web Browser', 'Mobile Web', 'iOS', 'Android'],
  playMode: ['MultiPlayer', 'CoOp'],
  applicationCategory: 'GameApplication',
  operatingSystem: 'Any',
  inLanguage: 'en',
  isAccessibleForFree: true,
  numberOfPlayers: {
    '@type': 'QuantitativeValue',
    minValue: 4,
    maxValue: 30,
  },
  author: {
    '@type': 'Person',
    name: 'Jeff Chan',
    url: 'https://superjeffc.com',
  },
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
};

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover"
        />

        <meta
          name="keywords"
          content="big bowl, fishbowl game, fishbowl party game, online word party game, taboo charades password, group party game, browser party game"
        />
        <meta name="author" content="Jeff Chan" />
        <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large" />
        <link rel="canonical" href={SITE_URL} />

        {/* PWA & Mobile */}
        <meta name="theme-color" content="#2563eb" />
        <meta name="application-name" content="Big Bowl" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Big Bowl" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=2" />
        <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=2" />
        <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png?v=2" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-v2.png?v=2" />

        {/* Open Graph */}
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Big Bowl" />
        <meta property="og:url" content={SITE_URL} />
        <meta property="og:title" content={SITE_TITLE} />
        <meta property="og:description" content={SITE_DESCRIPTION} />
        <meta property="og:image" content={OG_IMAGE_URL} />
        <meta property="og:image:type" content="image/png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta
          property="og:image:alt"
          content="Big Bowl — Free Online Fishbowl & Word Party Game with Taboo, Charades, and Password rounds"
        />
        <meta property="og:locale" content="en_US" />

        {/* Twitter / X Card */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={SITE_TITLE} />
        <meta name="twitter:description" content={SITE_DESCRIPTION} />
        <meta name="twitter:image" content={OG_IMAGE_URL} />
        <meta
          name="twitter:image:alt"
          content="Big Bowl — Free Online Fishbowl & Word Party Game with Taboo, Charades, and Password rounds"
        />

        {/* Structured Data (VideoGame) */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(VIDEO_GAME_LD) }}
        />

        <ScrollViewStyleReset />
        <script src="/sw-register.js" defer />
      </head>
      <body>
        {children}
        <noscript>
          <main
            style={{
              maxWidth: '680px',
              margin: '32px auto',
              padding: '24px',
              fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
              color: '#0f172a',
              lineHeight: 1.6,
            }}
          >
            <h1>Big Bowl — Free Online Fishbowl &amp; Word Party Game</h1>
            <p>
              Big Bowl is a free browser-based Fishbowl word party game for groups and game nights.
              One host creates a 4-digit room lobby with a QR code, and everyone scans to toss 5 or
              more words into the shared bowl from their own phone — no app download or sign-up
              required.
            </p>
            <h2>How to Play</h2>
            <ul>
              <li>
                <strong>4-Digit QR Room Lobby:</strong> Open a room, share the QR code or 4-digit
                code, and collect anonymous words from every player.
              </li>
              <li>
                <strong>Round 1 — Taboo:</strong> Describe the word using phrases or sentences
                without saying any part of the word itself.
              </li>
              <li>
                <strong>Round 2 — Charades:</strong> Act out the same bowl of words using gestures
                only with no talking or sound effects.
              </li>
              <li>
                <strong>Round 3 — Password:</strong> Give a single one-word clue to help your team
                guess the remaining words.
              </li>
              <li>
                <strong>Live Spectator Scoreboard:</strong> Watch the 60-second turn timer, team
                scores, and remaining word count update in real time without spoiling the bowl.
              </li>
            </ul>
            <p>Enable JavaScript to host or join a live Big Bowl room.</p>
          </main>
        </noscript>
      </body>
    </html>
  );
}
