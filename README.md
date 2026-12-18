# Yorkshire Pet Cremation Directory

Yorkshire Pet Cremation Directory ([yorkshirepetcremation.co.uk](https://yorkshirepetcremation.co.uk)) is a trading name of Expert Media. It is an independent directory of pet cremation providers across North, East, South and West Yorkshire.

## Build locally

```bash
node scripts/build.mjs
```

The script reads `config/yorkshire.json`, the provider and resource data, image assets, and `functions/api/subscribe.js`. It writes the static site to `site/` and generates `_worker.js` (the Pages worker for `/api/subscribe` and `/api/contact`). `site/` is gitignored and is rebuilt on each run.

## Automatic deployment

Pushes to `main`, and manual runs from the Actions tab, deploy with [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). The workflow checks out the repo, installs Node 22, runs `node scripts/build.mjs`, copies `_worker.js` to `site/_worker.js`, and publishes the `site` directory to the Cloudflare Pages project `yorkshire-pet-cremation` on the `main` branch. Copying the worker into the output deploys it with the static assets and leaves the existing `SIGNUPS_DB` D1 binding on the Pages project unchanged.

The workflow does not change DNS, custom domains, or Email Routing.

Add these GitHub repository secrets before the first deploy:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with the Pages Edit permission |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
