/* Offline-first Service Worker for مِحْبَرَة (mamluk-glyphs-studio) */
const CACHE_NAME = 'mihbara-offline-v6-1798207858586';
const CORE_ASSETS = [
  './assets/index-DChGA4JN.css',
  './assets/index-Di7jAp3E.js',
  './',
  './index.html',
  './manifest.webmanifest',
  './references/letters/01_alif.svg',
  './references/letters/02_baa.svg',
  './references/letters/03_taa.svg',
  './references/letters/04_thaa.svg',
  './references/letters/05_jeem.svg',
  './references/letters/06_haa.svg',
  './references/letters/07_khaa.svg',
  './references/letters/08_dal.svg',
  './references/letters/09_thal.svg',
  './references/letters/10_raa.svg',
  './references/letters/11_zay.svg',
  './references/letters/12_seen.svg',
  './references/letters/13_sheen.svg',
  './references/letters/14_sad.svg',
  './references/letters/15_dad.svg',
  './references/letters/16_taa_emph.svg',
  './references/letters/17_zaa_emph.svg',
  './references/letters/18_ayn.svg',
  './references/letters/19_ghayn.svg',
  './references/letters/20_faa.svg',
  './references/letters/21_qaf.svg',
  './references/letters/22_kaf.svg',
  './references/letters/23_lam.svg',
  './references/letters/24_meem.svg',
  './references/letters/25_noon.svg',
  './references/letters/26_haa_final.svg',
  './references/letters/27_waw.svg',
  './references/letters/28_yaa.svg',
  './references/atabeg_full_28_alphabet_sheet.png',
  './references/atabeg_alif_to_zay_sheet.png',
  './references/inscriptions/red_combined_lahu_to_tijara_refined.svg',
  './references/inscriptions/red_panel_03b_lahu_fiha_bilghudu_wal_asal_refined.svg',
  './references/inscriptions/red_panel_04_alasal_rijal_la_tulhihim_tijara_refined.svg',
  './references/inscriptions/verse_fi_buyut_to_yusabbih.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => { }),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        // Refresh in background when online (stale-while-revalidate)
        fetch(req)
          .then((res) => {
            if (res && res.status === 200 && res.type === 'basic') {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
          })
          .catch(() => { });
        return cached;
      }

      return fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          // Offline fallback to cached index.html for navigations
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('', { status: 504 });
        });
    }),
  );
});
