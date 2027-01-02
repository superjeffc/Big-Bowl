# Big Bowl — Google Play (TWA) Launch Checklist

Target URL: `https://bigbowl.superjeffc.com`  
Android Package ID: `com.superjeffc.bigbowl`  
Target Android API Level: **Android 16 (API level 36+)**

---

## 1. Prerequisites

- Bubblewrap is configured in `~/.bubblewrap/config.json` (JDK 17 + Android SDK `android-36`), and the upload keystore is stored safely outside git at `/home/superjeffreyc_cs/.keystores/bigbowl-twa.keystore` (alias `bigbowl-upload`).
- Live web assets are deployed and reachable:
  - `https://bigbowl.superjeffc.com/site.webmanifest`
  - `https://bigbowl.superjeffc.com/.well-known/assetlinks.json` (`200 OK`, `Content-Type: application/json`, `Cache-Control: no-cache`)
  - `https://bigbowl.superjeffc.com/icon-512.png?v=2` and `https://bigbowl.superjeffc.com/icon-maskable-512.png?v=2`
  - Root domain policies: `https://superjeffc.com/privacy`, `https://superjeffc.com/terms`, and `https://superjeffc.com/data-deletion`

---

## 2. Build & Sign the Android App Bundle (`.aab`) with Bubblewrap

Run from `twa/` (with keystore env loaded from `~/.keystores/bigbowl-twa.env`):

```bash
cd twa
set -a && source ~/.keystores/bigbowl-twa.env && set +a
npx @bubblewrap/cli update --manifest=./twa-manifest.json
npx @bubblewrap/cli build
```

Verify `twa/app/build.gradle` targets API 36 (`compileSdkVersion 36`, `targetSdkVersion 36`, `minSdkVersion 24`, `orientation: 'default'`) before building.

- Upload artifact for Play Console: `twa/app-release-bundle.aab`
- Signed test APK for local sideload verification: `twa/app-release-signed.apk`

---

## 3. Post-Upload Step: Play App Signing & Digital Asset Links

Your Upload Key SHA-256 (`6F:3D:25:85:42:22:44:4F:F1:8C:02:4F:64:EA:3F:5F:B4:17:DF:04:27:1A:00:9C:0B:5E:EE:6A:EF:65:3B:A5`) is already live in `public/.well-known/assetlinks.json` with both required relations (`delegate_permission/common.handle_all_urls` and `delegate_permission/common.get_login_creds`).

After uploading `twa/app-release-bundle.aab` to Google Play Console:

1. Open **Grow → Deep links** (and **Test and release → Setup → App signing**) and copy **all** Google Play signing SHA-256 fingerprints listed for `com.superjeffc.bigbowl`.
2. Append those fingerprints alongside the Upload Key fingerprint in `public/.well-known/assetlinks.json`.
3. Commit, push, and run `npm run deploy`.
4. Verify live headers and Google's Digital Asset Links verifier:
   ```bash
   curl -i https://bigbowl.superjeffc.com/.well-known/assetlinks.json
   curl -s "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://bigbowl.superjeffc.com&relation=delegate_permission/common.handle_all_urls"
   ```

---

## 4. Data Safety & IARC Quick Reference

- **Privacy Policy URL:** `https://superjeffc.com/privacy`
- **Terms of Service URL:** `https://superjeffc.com/terms`
- **Data Deletion URL:** `https://superjeffc.com/data-deletion`
- **Ads:** No (`No, my app does not contain ads`)
- **In-App Purchases:** No (external web tip links are automatically hidden inside Android TWA / standalone mode)
- **Accounts Required:** No
- **Data Shared with Third Parties:** No
- **Data Encrypted in Transit:** Yes (HTTPS / WSS exclusively)
- **Ephemeral Room Data:** Anonymous player-entered word slips are held in Cloudflare Durable Objects only during lobby collection and automatically deleted as soon as gameplay begins (or after 1 hour max); active game state is saved locally in on-device storage.
- **Expected IARC Rating:** Everyone / ESRB E / PEGI 3 (no violence, no gambling, no ads, no IAP; note: players enter their own words into a private 4-digit room code for local group play).
