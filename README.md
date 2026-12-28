# Yorkshire Pet Cremation Directory

Yorkshire Pet Cremation Directory ([yorkshirepetcremation.co.uk](https://yorkshirepetcremation.co.uk)) is a trading name of Expert Media. It is an independent directory of pet cremation providers across North, East, South and West Yorkshire.

## Build locally

```bash
node scripts/build.mjs
```

The script reads `config/yorkshire.json`, the provider and resource data, image assets, and `functions/api/subscribe.js`. It writes the static site to `site/` and generates `_worker.js` (the Pages worker for `/api/subscribe` and `/api/contact`). `site/` is gitignored and is rebuilt on each run. The build then runs the accuracy checks and fails if counts, listing data or page dates are inconsistent.

## Keeping counts and dates accurate

Provider totals, area totals and the published-price count are generated from `data/yorkshire-providers.json`. In the region config, write `{provider_count}` and `{tiered_price_count}` rather than typing the numbers.

Page dates live in `data/yorkshire-page-dates.json`:

- `listings_checked` is the date the provider listings were last verified. Keep `config.last_updated` in step with it. Do not move this date unless the listings were actually rechecked.
- `current_update` is the date of the latest content update.
- Each page has `published` and `modified` dates. Change `modified` only when that page's content changes.

When you change a page:

1. Set `current_update` to the update date.
2. Set that page's `modified` date to the same value.
3. Rebuild without checks, then refresh the content manifest:

```bash
node scripts/build.mjs --skip-checks
node scripts/accuracy.mjs refresh
node scripts/build.mjs
```

If a page changes and its date or manifest hash is not updated, the build fails and deployment is blocked. The same files and scripts can be copied for another regional directory by using that region's slug in the data filenames.

## Automatic deployment

Pushes to `main`, pull requests, and manual runs from the Actions tab use [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). The workflow checks out the repo, installs Node 22, and runs `node scripts/build.mjs`, which also runs the accuracy checks. On `main` and manual runs it then copies `_worker.js` to `site/_worker.js` and publishes the `site` directory to the Cloudflare Pages project `yorkshire-pet-cremation` on the `main` branch. Pull requests build and check only. Copying the worker into the output deploys it with the static assets and leaves the existing `SIGNUPS_DB` D1 binding on the Pages project unchanged.

The workflow does not change DNS, custom domains, or Email Routing.

Add these GitHub repository secrets before the first deploy:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with the Pages Edit permission |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
