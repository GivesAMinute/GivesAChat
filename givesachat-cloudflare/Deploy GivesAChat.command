#!/bin/bash
# Publishes the GivesAChat worker (chat overlay + popups) to Cloudflare.
cd "$(dirname "$0")"
echo "Publishing GivesAChat…"
npx --yes wrangler@4.122.0 deploy || { read -n 1 -s -r -p "Deploy failed - see above. Press any key to close."; exit 1; }
echo
echo "Done. Check it's live: https://givesachat-cloudflare.benonkoebsch.workers.dev/version"
read -n 1 -s -r -p "Press any key to close."
