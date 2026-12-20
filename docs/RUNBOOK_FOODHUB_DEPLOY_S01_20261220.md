# FoodHub production orders on VPS2

## Identify the live application

Use the [VPS2 cutover record](https://github.com/takatakca/foodhubca/issues/358#issuecomment-7873243347) and [operator receipt](https://github.com/takatakca/foodhubca/issues/358#issuecomment-7878306468). The former VPS1 app also received builds. Do not redeliver its webhook, re-enable the retired Actions writer or start another order consumer.

1. Check the [hub](https://foodhub.on2go.ca/hub), [release](https://foodhub.on2go.ca/api/release), [health](https://foodhub.on2go.ca/api/health) and [screen gateway](https://ecrans.on2go.ca/healthz). An offline page is cached and cannot establish order delivery. A timeout has no HTTP status.
2. In Coolify match the domain, VPS2, repository, branch, proxy upstream, persistent data, actual image revision, last successful deployment and scheduler ownership. The cutover recorded application `foodhubca-vps2` (`mnf5bnh0txpqlwwedg1odmyo`) and service `foodhub-ecrans-relais-vps2` (`jjqgapeykhg8u2qjvgjo4arp`). Verify both before acting. Check the deployment queue and whether an old worker still writes. If the control plane also times out, use the existing host console to inspect resources, proxy and container health first.
3. Preserve profiles, logs, current settings and a known healthy VPS2 rollback image. Address the observed failure before deploying. Use the verified native VPS2 application once for the approved revision. Record its deployment ID, time and image digest. Keep one scheduler and one relay. Avoid simultaneous Chromium restarts per the [prior outage](https://github.com/takatakca/foodhubca/issues/358#issuecomment-7878690087).
4. Verify the running image's commit against the approved full SHA and the public response. A runtime release marker can be stale. Changing the marker alone cannot prove delivery. Verify the relay version separately.

## Check public readiness

Run `npm run verify:live -- --read-only --url https://foodhub.on2go.ca/ --sha "$APPROVED_FULL_SHA"` with the approved 40-character commit. Separately verify HTTP 200 on health with all seven checks passing, the gateway, login, directory and CORS, and HTTP 401 on the orders API without credentials. Hold activation on a mismatch, error or stale evidence.

## Prove an actual order

1. Open [Stores and screens](https://foodhub.on2go.ca/stores/screens). Check s01 first, then s02, s09, s10, s15 and s16 individually. The operator verifies the provider account, active order view, correct assigned store and kitchen, capture reader and two advancing heartbeats at least two minutes apart. Do not share signed screen URLs. The Skip management portal and Android count observer cannot deliver order lines. Verify an order-detail integration separately for Skip.
2. Inspect [store mapping](https://foodhub.on2go.ca/stores/mapping) and a fresh authorized store inventory. Verify Clover registers with the operator and follow [Option A](FOODHUB_OPTION_A_APPLY_PACKET.md) for Uber. Never infer readiness from a local online flag.
3. Reconcile a genuine provider order and provider-side acceptance with authenticated relay delivery to `POST /api/foodhub/screens/orders`, exactly one FoodHub order and its `screen_capture` event in [order history](https://foodhub.on2go.ca/orders?view=history). Verify screen, provider ID, kitchen, items, quantities, total and times. Local acceptance alone cannot prove marketplace acceptance.
4. Independently match the Clover order and intended register to that FoodHub order, including lines and total. Confirm the kitchen alert and ticket with the operator. Record sanitized references and timestamps. Do not resubmit an uncertain order, enable unverified stores or treat a simulation as a sale.

Record the release and operating evidence separately in the signed handoff. Report any unproven step explicitly.
