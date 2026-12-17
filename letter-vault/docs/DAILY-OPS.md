# The Letter Vault — kratke operativne upute (produkcija)

Za svakodnevni rad. Vrijednosti tajni/tokena **nikad** ne upisuj u chat, commit ili ticket.

## Produkcijske poveznice

| Što | URL |
|-----|-----|
| Affiliate administracija | https://becoming366.com/letter-vault/admin/affiliates |
| Partnerska ploča | https://becoming366.com/letter-vault/affiliate/ |
| Affiliate uvjeti (terms e) | https://becoming366.com/letter-vault/affiliate/terms |
| Writer / app | https://becoming366.com/letter-vault/app/ |
| Letter Vault sales | https://becoming366.com/letter-vault/ |
| Book product (Instagram / canonical) | https://becoming366.com/shop/the-life-you-havent-lived-yet.html |
| Book product (clean URL) | https://becoming366.com/shop/the-life-you-havent-lived-yet |
| Shop listing | https://becoming366.com/shop |

## Koji administratorski token za što

Spremi ih lokalno (npr. password manager). U nastavku su **samo imena** — ne vrijednosti.

| Ime tajne / tokena | Čemu služi | Gdje ga unosiš |
|--------------------|------------|----------------|
| `LETTER_VAULT_AFFILIATE_ADMIN_TOKEN` | Affiliate administracija (lista partnera, status, isplate) | Polje „Administratorski token“ na https://becoming366.com/letter-vault/admin/affiliates (`Authorization: Bearer …`) |
| `LETTER_VAULT_PRODUCTION_ADMIN_TOKEN` | Produkcijski ops: poklanjanje pisma, Surprise interno testiranje, ostali production ops endpointi | Env var za skriptu poklanjanja ili header `X-Letter-Vault-Staging-Admin` na Worker API |
| `LETTER_VAULT_STAGING_ADMIN_TOKEN` | Samo **staging** — ne koristi ga za produkcijski gift/affiliate | Staging okruženje |

**Napomena:** affiliate admin i production admin su **odvojeni** tokeni. Ne zamjenjuj ih.

## Poklanjanje besplatnog pisma (complimentary SINGLE)

Nije Stripe kupnja. Ne stvara affiliate proviziju.

1. Otvori terminal u korijenu repozitorija (grana SoT, vidi dolje).
2. Postavi token **samo u lokalnoj sesiji** (PowerShell):

```powershell
$env:LETTER_VAULT_PRODUCTION_ADMIN_TOKEN = "<tvoj production admin token>"
```

3. Pokreni skriptu (primjer):

```powershell
node letter-vault/scripts/issue-production-gift-entitlement.mjs --email prijatelj@email.com --gift-key ig-giveaway-maria-2026-03
```

Opcionalno:

- `--locale hr` ili `--locale en` (zadano `en`)
- `--no-email` — ne šalje email; access code i dalje ispiše jednom u terminalu

4. Odmah kopiraj **ACCESS CODE** iz ispisa — prikazuje se jednom.
5. Primatelj ulazi na https://becoming366.com/letter-vault/app/ s tim kodom.
6. Po želji odmah očisti env: `Remove-Item Env:LETTER_VAULT_PRODUCTION_ADMIN_TOKEN`

`gift-key` mora biti stabilan i jedinstven po poklonu (ponovni isti ključ ne izdaje novo pismo).

## Grana za sve buduće izmjene

**Koristi:** `cursor/production-consolidated-ea58`

To je aktivni produkcijski izvor istine (Worker + Pages). Ne grana se od gift-only / book-only / starih lineageova. Detalji: `PRODUCTION-SOURCE-OF-TRUTH.md`.

Prije svake produkcijske objave: obvezni regresijski testovi + Pages Functions za affiliate proxy (vidi SoT / `COORDINATED-PRODUCTION-RESTORE.md`).
