# GATP Payment Review

An internal, single-workspace Vercel app with two pages. Authorize.net supports sandbox and production. QuickBooks uses production. No seeded transactions, demo mode, or stored payment records. Everyone with site access can read the merchant report and connect a QuickBooks company in their own browser. Use only with trusted operators.

## Deploy from GitHub

1. Extract this archive. Put its contents at the root of a private GitHub repository. Include api/, public/, package.json and vercel.json. Never upload populated environment files. Include package-lock.json. The build copies the pinned fflate library for browser Excel exports.
2. Import that repository into Vercel. Choose Other, Node 24.x, root directory at the repository root, build command npm run build and output directory public. Deploy once to obtain a stable production domain. Access to API data is blocked until configured.
3. Enable Vercel Authentication under Settings → Deployment Protection → All Deployments, including the production domain. Preview-only protection is insufficient. Verify in a signed-out private window that both the production homepage and /api/app require Vercel access. If your plan lacks production protection, keep financial access disabled until you have an equivalent access gateway covering all routes. The confirmation flag is a manual acknowledgment. It cannot enforce or detect Vercel settings. Without external protection anyone reaching the site could view payments and manage QuickBooks.
4. In Vercel Project Settings → Environment Variables, set the following for Production only. Keep production secrets out of preview deployments. Use the same canonical host for browser access and Intuit.
5. Redeploy after setting variables. The app opens directly to Transaction Review. Set a Vercel firewall rate limit on POST /api/app and restrict the site to your team. Ensure Intuit can redirect the signed-in operator back to the app.

| Variable | Value |
| --- | --- |
| APP_URL | Exact HTTPS origin, no trailing slash or path |
| PROTECTED_DEPLOYMENT_CONFIRMED | Set to true only after verifying access protection below. |
| APP_KEY | Separate encryption secret. Run openssl rand -hex 32. Keep a secure backup. |
| AUTHORIZE_NET_ENVIRONMENT | Use sandbox for test settlements or production for live settlements. Both credentials must match this setting. Reporting does not use the Signature Key. |
| AUTHORIZE_NET_API_LOGIN_ID | Matching Authorize.net API Login ID |
| AUTHORIZE_NET_TRANSACTION_KEY | Matching Authorize.net Transaction Key, distinct from the signature key |
| QBO_CLIENT_ID | Intuit production client ID |
| QBO_CLIENT_SECRET | Intuit production client secret |

## Authorize.net

In the selected Merchant Interface check Account → Settings → API Credentials & Keys and enable Transaction Details API reporting if required. Reuse existing credentials securely. Rotating a shared key may break other integrations.

Use Test connection to check credentials with authenticateTestRequest and then query today's settled batch list. An empty list still verifies reporting access. E00007 means authentication failed. Verify the API Login ID and full Transaction Key for the displayed environment in the deployed Vercel project. Redeploy after editing variables. Sandbox only shows sandbox records.

Choose a range containing a known settlement and click Review transactions. Compare against the merchant's settled batches using UTC settlement dates, inclusive, up to 31 days. The app requests getSettledBatchList and paginated getTransactionList. It includes settledSuccessfully payments and refundSettledSuccessfully refunds. Net is payments minus refunds before fees. USD merchants only. Pending, voided, failed and other transaction statuses are excluded. Large reports may hit the function time, row or response limits. Use smaller ranges. No charge, refund or write endpoint is called.

Unsettled transactions queries the current unsettled list and filters by UTC submission date. This is a snapshot, not a historical archive. Amounts may change before settlement. No settled net is calculated for this view.

Select a transaction ID for available customer, invoice, tax and item fields. CSV and Excel use the loaded report. Include details fetches individual transactions serially and can take time. Missing fields remain blank. Item IDs are merchant supplied and may differ from store SKUs. Protect downloaded files as customer data.

## Intuit QuickBooks Online

Use an Intuit developer app with QuickBooks Online Accounting production access. Complete Intuit's production requirements and register the exact production redirect URI under the production settings. Append /api/app to APP_URL, for example https://your-domain.vercel.app/api/app (no trailing slash). Never use a changing preview URL. The same function receives the GET callback and handles authenticated JSON POST requests.

Open QuickBooks Online, select Connect to QuickBooks, sign in at Intuit, choose the company and grant consent. Confirm the displayed company name and realm ID. Intuit's accounting scope permits broader access than this app uses. This app only reads CompanyInfo and manages OAuth tokens. It does not sync, post, or reconcile transactions. Disconnect revokes access for the workspace.

No database is required. OAuth state expires after ten minutes. The server encrypts QuickBooks credentials with APP_KEY in an HttpOnly cookie restricted to the API path and secured over HTTPS. Each browser connects separately. Reconnect after eight hours from authorization or token refresh, cookie deletion, or key rotation. Disconnect revokes access through Intuit and may affect other sessions for the same company. Clearing cookies alone does not revoke consent. Revoke old grants in Intuit when migrating. Never log cookies or OAuth callback queries.

## Local checks

Run npm ci and npm test with Node 24. Tests require no external services. For local UI checks copy .env.example to .env.local, use APP_URL=http://127.0.0.1:3000 and generate an APP_KEY. Run npm start and open that exact origin. Missing provider settings produce explicit errors. Only use production credentials on the secured deployment. Verify live consent and reports there. Local HTTP loopback skips deployment protection. Never expose the local server publicly.
