# Tomny public website — staging and publisher checklist

The public site is an independent static deployment in `cloud/site/` within the existing Cloud project. Do not change the root of the existing authenticated `cloud/web/` application: it has existing OAuth callback and distribution routes. Host the public site on the verified apex or www domain; the authenticated Hub and Cloud API may use a dedicated subdomain later. No backend database or Cloud credentials are required for this site.

## Preview
From `cloud/`: `python -m http.server 4173 --bind 127.0.0.1 --directory site`. Open http://127.0.0.1:4173. Run `npm run test:site` for the static route/link checks.

## Deployment (free static hosting)
Cloudflare Pages Direct Upload: create a Pages project for the public site, select the contents of `cloud/site`, and configure the purchased domain in Custom domains. Use the actual domain owned by the publisher; do not invent a domain. Cloudflare can issue HTTPS certificates after DNS is correctly configured. Do not replace DNS or nameservers without reviewing existing records and the owner's authorization. Do not purchase a plan or enable paid services. Alternatively, use a Git-integrated static deployment with root directory `cloud`, no build command, and output directory `site`.
Before public launch complete the following checklist, remove draft labels from approved legal documents, and change robots.txt to permit indexing. The static site currently intentionally displays draft status. It is not ready for OAuth review.

## Publisher information and compliance gates
- [ ] Confirm real domain and registrar, hosting authorization, publisher legal identity, public support contact and privacy request handling.
- [ ] Confirm approved desktop release URL and update homepage link; do not publish an untested binary or unverified download.
- [ ] Review actual Desktop and Cloud data flows, Google scopes, external AI providers, data transfer consent, retention/deletion behavior and revocation. Do not claim local-only processing: connector tool results may reach the selected model and conversation history.
- [ ] Restrict Google data to permitted user-facing features; prevent transfers to providers that use the data for training, advertising or other disallowed purposes. Check applicable retention/AI agent policy, user consent, safeguards against prompt injection and human review for sensitive operations. Verify functionality and enforcement before making a final Limited Use statement.
- [ ] Approve final privacy policy and terms, effective date, support/deletion contact and retention schedule. Review all text against deployed behavior; the draft is not a legal or compliance certification.
- [ ] Deploy the public site, verify HTTPS and that /, /privacy/, /terms/, /google/ load without login.
- [ ] Verify domain ownership in Google Search Console from the account that owns/edits Google Cloud project tomny-connectors-14825549; add authorized domain and actual URLs in Google Auth Platform Branding.
- [ ] Complete Data Access scope declaration and Google verification, including any required restricted-scope security assessment. Do not assume approval or permanent free API usage. Complete provider-side Google action confirmations and real-account tests before general availability.
- [ ] Do not deploy the private Cloud database/API simply to satisfy Google homepage requirements.

References:
https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
https://developers.google.com/workspace/workspace-api-user-data-developer-policy
https://developers.google.com/workspace/guides/quota-usage-tiers
