# GATP Payment Review

An internal, single-workspace Vercel app with two pages. Production APIs only. No seeded transactions, demo mode, or stored payment records. Every signed-in operator can read the merchant report and manage the same QuickBooks company. Use only with trusted operators.

## Deploy from GitHub

1. Extract this archive. Put its contents at the root of a private GitHub repository. Include api/, public/, package.json and vercel.json. Never upload populated environment files. No dependencies or build step are required.
2. Import that repository into Vercel. Choose Other, Node 24.x, root directory at the repository root, no build command and output directory public. Deploy once to obtain a stable production domain. Access to API data is blocked until configured.
3. In Vercel Project Settings → Environment Variables, set the following for Production only. Keep production secrets out of preview deployments. Use the same canonical host for browser access and Intuit.
4. Redeploy after setting variables. Visit the production URL and sign in. Set a Vercel firewall rate limit on POST /api/app and restrict the site to your team where possible. Ensure Intuit can redirect the signed-in operator back to the app.

| Variable | Value |
| --- | --- |
| APP_URL | Exact HTTPS origin, no trailing slash or path |
| APP_PASSWORD | Shared operator password. Generate a unique random value with openssl rand -hex 24. Minimum 20 characters. |
| APP_KEY | Separate encryption secret. Run openssl rand -hex 32. Keep a secure backup. |
| AUTHORIZE_LOGIN_ID | Live Authorize.net API Login ID |
| AUTHORIZE_TRANSACTION_KEY | Live Authorize.net Transaction Key, distinct from the signature key |
| QBO_CLIENT_ID | Intuit production client ID |
| QBO_CLIENT_SECRET | Intuit production client secret |
| UPSTASH_REDIS_REST_URL | HTTPS REST URL of a dedicated persistent Upstash Redis database |
| UPSTASH_REDIS_REST_TOKEN | Standard read/write REST token from that database |

## Authorize.net

In the live Merchant Interface check Account → Settings → API Credentials & Keys and enable Transaction Details API reporting if required. Reuse existing credentials securely. Rotating a shared key may break other integrations.

Choose a range containing a known settlement and click Review transactions. Compare against the merchant's settled batches using UTC settlement dates, inclusive, up to 31 days. The app requests getSettledBatchList and paginated getTransactionList. It includes settledSuccessfully payments and refundSettledSuccessfully refunds. Net is payments minus refunds before fees. USD merchants only. Pending, voided, failed and other transaction statuses are excluded. Large reports may hit the function time, row or response limits. Use smaller ranges. No charge, refund or write endpoint is called.

## Intuit QuickBooks Online

Use an Intuit developer app with QuickBooks Online Accounting production access. Complete Intuit's production requirements and register the exact production redirect URI under the production settings. Append /api/app to APP_URL, for example https://your-domain.vercel.app/api/app (no trailing slash). Never use a changing preview URL. The same function receives the GET callback and handles authenticated JSON POST requests.

Open QuickBooks Online, select Connect to QuickBooks, sign in at Intuit, choose the company and grant consent. Confirm the displayed company name and realm ID. Intuit's accounting scope permits broader access than this app uses. This app only reads CompanyInfo and manages OAuth tokens. It does not sync, post, or reconcile transactions. Disconnect revokes access for the workspace.

OAuth state expires after ten minutes. Tokens are encrypted with APP_KEY in Redis, refreshed on demand and subject to Intuit expiry. Reconnect after prolonged inactivity. Keep Redis private with eviction disabled. Disconnect before changing APP_KEY, database or Intuit app. If access is lost, revoke through Intuit. Never log tokens, OAuth callback queries, passwords or financial responses.

## Local checks

Run npm test with Node 24. Tests require no external services. For local UI checks copy .env.example to .env.local, use APP_URL=http://127.0.0.1:3000 and generate separate APP_PASSWORD and APP_KEY values. Run npm start and open that exact origin. Missing provider settings produce explicit errors. Only use production credentials on the secured deployment. Verify live consent and reports there.

Sessions last eight hours. Sign out on shared devices. Rotate APP_PASSWORD and redeploy to invalidate existing sessions. This shared login does not provide individual audit trails or MFA.
